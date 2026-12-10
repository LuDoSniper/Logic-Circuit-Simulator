import { componentSignals, signalInterpretation } from "./SignalSemantics"
import { isWeightedLaneGroup } from "./BusBits"
import { LogicEditor, type DrawParams } from "./LogicEditor"
import { CustomComponent } from "./components/CustomComponent"
import type { Component } from "./components/Component"
import type { DrawableParent } from "./components/Drawable"
import type { Node } from "./components/Node"
import { DrawZIndex } from "./drawutils"
import { getLang } from "./strings"
import { binarySignal, formatSignal, appendDebugSample, matchesBreakpoint, type DebugFormat, type DebugSample } from "./DebugSignals"

export type DebugReplay = { root: DrawableParent, title: string, count: number, next: () => string | undefined, reset: () => DebugReplay }
type Signal = { component: Component, nodes: readonly Node[], name: string }
type Watch = { signal: Signal, trace: DebugSample[], target: string, value: string, row: HTMLElement }
const tr = (fr: string, en: string) => getLang() === "fr" ? fr : en
function el<K extends keyof HTMLElementTagNameMap>(tag: K, text = ""): HTMLElementTagNameMap[K] {
    const node = document.createElement(tag)
    node.textContent = text
    return node
}
function button(text: string, action: () => void): HTMLButtonElement {
    const b = el("button", text)
    b.type = "button"
    b.addEventListener("click", action)
    return b
}
function label(comp: Component): string {
    return (comp instanceof CustomComponent ? comp.customDef.caption + " · " : "") + (comp.ref ?? comp.def.type)
}
function alive(comp: Component): boolean {
    let c = comp
    for (;;) {
        if (![...c.parent.components.all()].includes(c)) return false
        if (!(c.parent instanceof CustomComponent)) return true
        c = c.parent
    }
}
function pathOf(comp: Component): string {
    const parts = [label(comp)]
    let p = comp.parent
    while (p instanceof CustomComponent) { parts.unshift(label(p)); p = p.parent }
    return parts.join(" / ")
}
function sameSignal(a: Signal, b: Signal): boolean {
    return a.component === b.component && a.nodes.length === b.nodes.length && a.nodes.every((n,i) => n === b.nodes[i])
}
function signals(comp: Component): Signal[] {
    const list: Signal[] = []
    for (const [direction, nodes] of [["IN", comp.inputs._all], ["OUT", comp.outputs._all]] as const) {
        const used = new Set<Node>()
        for (const node of nodes) {
            if (used.has(node)) continue
            const weighted = node.group !== undefined && isWeightedLaneGroup(comp.def.type,node.group.name,node.group.nodes.length,node.group.hasNameOverrides)
            const group: readonly Node[] = weighted ? node.group!.nodes : [node]
            group.forEach(n => used.add(n))
            list.push({component: comp, nodes: group, name: direction + " " + (weighted ? node.group!.name : node.fullName ?? node.idName)})
        }
    }
    return list
}
function valueOf(s: Signal) { return binarySignal(s.nodes.map(n => n.value)) }

/** Reads existing instances without switching editorRoot, reloading or saving. */
export class CircuitDebugger {
    private root: DrawableParent
    private base: DrawableParent
    private replay: DebugReplay | undefined
    private replayIndex = 0
    private replayNext = el("button")
    private replayReset = el("button")
    private replayMessage = ""
    private panel: HTMLElement | undefined
    private navigation = el("div")
    private list = el("div")
    private watchList = el("div")
    private history = el("div")
    private status = el("div")
    private notice = el("div")
    private canvas = el("canvas")
    private canvasScroll = el("div")
    private filter = el("input")
    private format: DebugFormat = "bin"
    private watches: Watch[] = []
    private rows: { signal: Signal, value: HTMLElement }[] = []
    private displayed: Component[] = []
    private raf: number | undefined
    private zoom = 1
    private clock: Signal | undefined
    private pauseButton: HTMLButtonElement | undefined
    private stepButton: HTMLButtonElement | undefined
    private clockButton: HTMLButtonElement | undefined
    private clockLabel = el("span")
    private hitBounds: {x:number,y:number,scale:number} | undefined
    private lastTime = -1
    private stopped = false

    public constructor(private readonly editor: LogicEditor) { this.root = this.base = editor }
    public get isOpen() { return this.panel !== undefined }

    public open(root: DrawableParent) {
        if (this.replay) this.close()
        this.base = this.editor
        if (!this.panel) this.mount()
        this.navigate(root)
    }
    public openReplay(replay: DebugReplay, runToFailure = true) {
        this.close()
        this.replay = replay
        this.replayIndex = 0
        this.replayMessage = replay.title
        this.base = replay.root
        this.mount()
        this.navigate(replay.root)
        if (runToFailure) {
            for (let i=0; i<replay.count; i++) {
                if (!this.nextReplay()) break
            }
        }
        this.sample()
    }
    private nextReplay(): boolean {
        if (!this.replay || this.replayIndex >= this.replay.count) return false
        try {
            const message = this.replay.next()
            if (message === undefined) return false
            this.replayIndex++
            this.replayMessage = message
            this.sample()
            return true
        } catch (error) {
            this.replayMessage = String(error)
            this.sample()
            return false
        }
    }
    public close() {
        if (this.raf !== undefined) cancelAnimationFrame(this.raf)
        this.raf = undefined
        this.panel?.remove()
        this.panel = undefined
        this.watches = []
        this.rows = []
        this.displayed = []
        this.clock = undefined
        this.root = this.base = this.editor
        this.replay = undefined
        this.replayIndex = 0
        this.replayMessage = ""
        this.lastTime = -1
        this.watchList.replaceChildren()
        this.history.replaceChildren()
        this.clockLabel.textContent = ""
        this.notice.textContent = ""
    }
    private mount() {
        const p = this.panel = el("section")
        p.className = "logica-debugger"
        p.setAttribute("aria-label", tr("Débogueur de circuit", "Circuit debugger"))
        p.addEventListener("keydown", e => e.stopPropagation())
        const header = el("header")
        header.append(el("strong", tr("Débogueur · instances réelles", "Debugger · live instances")),
            button("×", () => this.close()))
        this.pauseButton = button("Pause", () => {
            if (this.editor.timeline.isPaused) this.editor.timeline.play()
            else this.editor.timeline.pause()
            this.sample()
        })
        this.stepButton = button(tr("Pas", "Step"), () => {
            this.editor.timeline.pause()
            this.editor.timeline.step()
            this.editor.recalcPropagateAndDrawIfNeeded(true)
            this.sample()
        })
        this.clockButton = button(tr("Front CLK", "Clock edge"), () => this.stepClock())
        this.replayNext = button(tr("Cas suivant","Next case"), () => { this.nextReplay() })
        this.replayReset = button(tr("Recommencer","Restart"), () => {
            if (!this.replay) return
            try { this.openReplay(this.replay.reset(),false) }
            catch (error) { this.notice.textContent = String(error) }
        })
        this.replayNext.hidden = this.replayReset.hidden = !this.replay
        this.pauseButton.hidden = this.stepButton.hidden = this.clockButton.hidden = !!this.replay
        const format = el("select")
        for (const [v, n] of [["bin","BIN"],["hex","HEX"],["unsigned","UINT"],["signed","INT"]] as const) {
            const option = el("option",n); option.value = v; format.append(option)
        }
        format.value = this.format
        format.addEventListener("change", () => { this.format = format.value as DebugFormat; this.sample() })
        const tools = el("div"); tools.className = "debug-tools"
        tools.append(this.pauseButton, this.stepButton, this.clockButton, this.replayNext, this.replayReset, format,
            button(tr("Effacer traces","Clear traces"), () => { this.watches.forEach(w => w.trace.length = 0); this.sample() }),
            button("−", () => { this.zoom = Math.max(.25, this.zoom / 1.4); this.draw() }),
            button("+", () => { this.zoom = Math.min(4, this.zoom * 1.4); this.draw() }))
        this.navigation.className = "debug-tools debug-path"
        this.status.className = "debug-status"
        this.notice.className = "debug-notice"
        this.canvasScroll.className = "debug-canvas-scroll"
        this.canvasScroll.append(this.canvas)
        // Reopening moves the same canvas and filter; assign handlers rather than stacking listeners.
        this.canvas.ondblclick = e => {
            if (!this.hitBounds) return
            const rect = this.canvas.getBoundingClientRect()
            const {x,y,scale} = this.hitBounds
            const px = (e.clientX-rect.left)*this.canvas.width/rect.width/scale+x
            const py = (e.clientY-rect.top)*this.canvas.height/rect.height/scale+y
            const comp = [...this.root.components.all()].reverse().find(c => c instanceof CustomComponent && Math.abs(px-c.posX)<=c.width/2 && Math.abs(py-c.posY)<=c.height/2)
            if (comp instanceof CustomComponent) this.navigate(comp)
        }
        this.filter.placeholder = tr("Filtrer composants / signaux","Filter components / signals")
        this.filter.type = "search"
        this.filter.oninput = () => this.renderComponents()
        this.list.className = "debug-components"
        this.watchList.className = "debug-watch"
        this.history.className = "debug-history"
        p.append(header,tools,this.navigation,this.status,this.notice,this.clockLabel,this.canvasScroll,this.filter,this.list,
            el("h4",tr("Signaux surveillés","Watch signals")),this.watchList,
            el("h4",tr("Chronogramme · transitions observées","Waveforms · observed transitions")),this.history)
        this.editor.html.rootDiv.append(p)
    }
    private navigate(root: DrawableParent) {
        this.root = root
        this.zoom = 1
        this.filter.value = ""
        this.navigation.replaceChildren()
        const chain: CustomComponent[] = []
        let p = root
        while (p instanceof CustomComponent) { chain.unshift(p); p = p.parent }
        this.navigation.append(button(this.replay ? tr("Copie de test","Test copy") : tr("Circuit principal","Main circuit"), () => this.navigate(this.base)))
        for (const comp of chain) this.navigation.append(el("span","›"),button(label(comp), () => this.navigate(comp)))
        this.renderComponents()
        this.sample()
    }
    private renderComponents() {
        this.list.replaceChildren()
        this.rows = []
        this.displayed = [...this.root.components.all()]
        const query = this.filter.value.toLowerCase().trim()
        for (const comp of this.displayed) {
            const ss = signals(comp)
            const name = label(comp)
            const matching = name.toLowerCase().includes(query) ? ss : ss.filter(s => s.name.toLowerCase().includes(query))
            if (query && !name.toLowerCase().includes(query) && !matching.length) continue
            const details = el("details")
            const summary = el("summary",name)
            details.append(summary)
            if (comp instanceof CustomComponent) details.append(button(tr("Entrer dans l’instance","Inspect instance"), () => this.navigate(comp)))
            for (const s of matching) {
                const row = el("div"); row.className = "debug-signal"
                const value = el("code",formatSignal(valueOf(s),this.format))
                this.rows.push({signal:s,value})
                row.append(el("span",s.name), value, button("+ Watch", () => this.addWatch(s)))
                if (!this.replay && s.nodes.length === 1) row.append(button("CLK", () => {
                    this.clock = s
                    this.clockLabel.textContent = "CLK: "+pathOf(comp)+" / "+s.name
                    this.sample()
                }))
                details.append(row)
            }
            this.list.append(details)
        }
    }
    private addWatch(signal: Signal) {
        if (this.watches.some(w => sameSignal(w.signal, signal))) return
        if (this.watches.length >= 32) { this.notice.textContent = tr("Limite : 32 signaux.","Limit: 32 signals."); return }
        const row = el("div"); row.className = "debug-watch-row"
        const watch: Watch = {signal,trace:[],target:"",value:"",row}
        const condition = el("input")
        condition.hidden = !!this.replay
        condition.placeholder = tr("Arrêt = valeur binaire","Break = binary value")
        condition.title = tr("Suspend lors d’une transition vers cette valeur (0, 1, ?, Z).","Pause on transition to this value (0, 1, ?, Z).")
        condition.addEventListener("input", () => {
            const target = condition.value.trim().toUpperCase()
            watch.target = /^[01?Z]+$/.test(target) && target.length === signal.nodes.length ? target : ""
            condition.setCustomValidity(!target || watch.target ? "" : tr("Valeur binaire de largeur incorrecte","Invalid binary width"))
        })
        const v = el("code")
        v.className = "debug-watch-value"
        row.append(el("span",pathOf(signal.component)+" / "+signal.name),v,condition,button("×", () => {
            this.watches = this.watches.filter(w => w !== watch)
            row.remove(); this.sample()
        }))
        this.watchList.append(row)
        this.watches.push(watch)
        this.sample()
    }
    private stepClock() {
        const clock = this.clock
        if (!clock || !alive(clock.component)) return
        const timeline = this.editor.timeline
        timeline.pause()
        this.stopped = false
        let previous = valueOf(clock)
        for (let i=0; i<512 && timeline.state.hasCallbacks; i++) {
            timeline.step()
            this.editor.recalcPropagateAndDrawIfNeeded(true)
            const current = valueOf(clock)
            if ((previous === "0" && current === "1") || (previous === "1" && current === "0") || this.stopped) {
                this.sample(); return
            }
            previous = current
        }
        this.notice.textContent = tr("Aucun front observé (512 pas maximum).","No edge observed (512 steps maximum).")
        this.sample()
    }
    private displaySignal(signal: Signal, raw: string): string {
        const formatted = formatSignal(raw,this.format)
        if(this.replay || !this.editor.architectureProject.annotations.length)return formatted
        const live=componentSignals(signal.component).find(s=>s.nodes.length===signal.nodes.length&&s.nodes.every((n,i)=>n===signal.nodes[i]))
        const semantic=live?signalInterpretation(this.editor.architectureProject,live):undefined
        return semantic?formatted+" · "+(semantic.valid?"":"⚠ ")+semantic.text:formatted
    }
    public sample() {
        if (!this.panel) return
        if (this.root instanceof CustomComponent && !alive(this.root)) {
            this.navigate(this.base)
            return
        }
        const t = this.editor.timeline
        const time = this.replay ? this.replayIndex : t.logicalTime()
        const current = [...this.root.components.all()]
        if (current.length !== this.displayed.length || current.some((c,i) => c !== this.displayed[i])) this.renderComponents()
        if (time < this.lastTime) this.watches.forEach(w => { w.trace.length = 0; w.value = "" })
        this.lastTime = time
        if (this.clock && !alive(this.clock.component)) { this.clock = undefined; this.clockLabel.textContent = "" }
        for (const {signal,value} of this.rows) value.textContent = this.displaySignal(signal,valueOf(signal))
        for (const w of this.watches) {
            const valid = alive(w.signal.component) && w.signal.nodes.every(n => n.isAlive)
            const v = valid ? valueOf(w.signal) : ""
            if (valid && !this.editor.runningTests) {
                if (!this.replay && w.target && matchesBreakpoint(w.value || undefined,v,w.target)) {
                    t.pause()
                    this.stopped = true
                    this.notice.textContent = tr("Point d’arrêt : ","Breakpoint: ")+pathOf(w.signal.component)+" / "+w.signal.name+" = "+v
                }
                appendDebugSample(w.trace,time,v)
            }
            w.value = v
            const valueNode = w.row.querySelector(".debug-watch-value")
            if (valueNode) valueNode.textContent = valid ? this.displaySignal(w.signal,v) : tr("Instance supprimée","Instance removed")
        }
        this.status.textContent = this.replay ? tr("Copie isolée · cas ","Isolated copy · case ")+this.replayIndex+"/"+this.replay.count+" · "+this.replayMessage : (t.isPaused ? tr("En pause","Paused") : tr("Active","Running"))+" · "+time+" ms"
        this.replayNext.disabled = !this.replay || this.replayIndex >= this.replay.count
        if (this.pauseButton) { this.pauseButton.textContent = t.isPaused ? tr("Reprendre","Resume") : "Pause"; this.pauseButton.disabled = this.editor.runningTests }
        if (this.stepButton) this.stepButton.disabled = !t.state.hasCallbacks || this.editor.runningTests
        if (this.clockButton) this.clockButton.disabled = !this.clock || !t.state.hasCallbacks || this.editor.runningTests
        if (this.raf === undefined) this.raf = requestAnimationFrame(() => { this.raf=undefined; if (this.panel) { this.draw(); this.drawHistory() } })
    }
    private draw() {
        const comps = [...this.root.components.all()]
        if (!comps.length) { this.canvas.width=400; this.canvas.height=100; this.hitBounds=undefined; return }
        const minX = Math.min(...comps.map(c=>c.posX-c.width/2))-35
        const minY = Math.min(...comps.map(c=>c.posY-c.height/2))-35
        const width = Math.max(1,Math.max(...comps.map(c=>c.posX+c.width/2))+35-minX)
        const height = Math.max(1,Math.max(...comps.map(c=>c.posY+c.height/2))+35-minY)
        const scale = Math.min(4096/width,4096/height,this.zoom*Math.min(1,Math.max(300,this.canvasScroll.clientWidth-16)/width))
        this.canvas.width=Math.max(1,Math.ceil(width*scale))
        this.canvas.height=Math.max(1,Math.ceil(height*scale))
        this.canvas.style.width=this.canvas.width+"px"
        this.canvas.style.height=this.canvas.height+"px"
        this.hitBounds={x:minX,y:minY,scale}
        const g=LogicEditor.getGraphics(this.canvas)
        g.setTransform(scale,0,0,scale,-minX*scale,-minY*scale)
        const params: DrawParams={drawTime:this.editor.timeline.logicalTime(),drawTimeAnimationFraction:undefined,currentCompUnderPointer:null,currentSelection:undefined,highlightedItems:undefined,highlightColor:undefined,anythingMoving:false,currentDrawingScale:scale,xrayLevel:0}
        const drawComp=(c:Component)=>{c.draw(g,params); for(const n of c.allNodes()) n.draw(g,params)}
        try {
            for(const c of this.root.components.withZIndex(DrawZIndex.Background)) drawComp(c)
            this.root.linkMgr.draw(g,params)
            for(const c of this.root.components.withZIndex(DrawZIndex.Normal)) drawComp(c)
        } catch (error) { console.warn("Debugger schematic rendering failed",error) }
    }
    private drawHistory() {
        this.history.replaceChildren()
        const width=640, left=12, right=width-12
        const all=this.watches.flatMap(w=>w.trace)
        if (!all.length) return
        const start=Math.min(...all.map(s=>s.time))
        const end=Math.max(start+1,this.lastTime,...all.map(s=>s.time))
        const x=(t:number)=>left+(t-start)/(end-start)*(right-left)
        const ns="http://www.w3.org/2000/svg"
        for (const w of this.watches) {
            this.history.append(el("small",pathOf(w.signal.component)+" / "+w.signal.name))
            const svg=document.createElementNS(ns,"svg")
            svg.setAttribute("viewBox","0 0 "+width+" 34")
            const line=document.createElementNS(ns,"path")
            const parts:string[]=[]
            const y=(v:string)=>v==="1"?6:v==="0"?25:16
            w.trace.forEach((s,i)=>{
                const yy=w.signal.nodes.length===1?y(s.value):16
                parts.push(i===0?"M "+x(s.time)+" "+yy:"H "+x(s.time)+" V "+yy)
                if (w.signal.nodes.length>1 || !/^[01]$/.test(s.value)) {
                    const text=document.createElementNS(ns,"text")
                    text.setAttribute("x",String(x(s.time)+3)); text.setAttribute("y","12")
                    text.setAttribute("fill","currentColor"); text.setAttribute("font-size","10")
                    text.textContent=formatSignal(s.value,this.format)
                    svg.append(text)
                }
                const marker=document.createElementNS(ns,"circle")
                marker.setAttribute("cx",String(x(s.time))); marker.setAttribute("cy",String(yy)); marker.setAttribute("r","2.5"); marker.setAttribute("fill","currentColor")
                const title=document.createElementNS(ns,"title");title.textContent=s.time+(this.replay?" · ":" ms · ")+s.value;marker.append(title);svg.append(marker)
            })
            if(parts.length) parts.push("H "+right)
            line.setAttribute("d",parts.join(" "));line.setAttribute("fill","none");line.setAttribute("stroke","currentColor");line.setAttribute("stroke-width","1.5")
            svg.prepend(line);this.history.append(svg)
        }
        this.history.append(el("small",start+(this.replay?" → ":" ms → ")+end+(this.replay?" · ":" ms · ")+tr("256 transitions max. par signal","256 transitions max. per signal")))
    }
}
