import test from "node:test"
import assert from "node:assert/strict"
import { createServer } from "node:http"
import { readFile, mkdtemp, rm } from "node:fs/promises"
import { existsSync } from "node:fs"
import { spawn, spawnSync } from "node:child_process"
import { tmpdir } from "node:os"
import { join, resolve, extname, sep } from "node:path"
import { fileURLToPath } from "node:url"

const root = fileURLToPath(new URL("../",import.meta.url))
const chrome = process.env.CHROME_BIN || ["google-chrome","chromium","chromium-browser"].find(cmd => spawnSync(cmd,["--version"],{stdio:"ignore"}).status===0)
const delay = ms => new Promise(resolve=>setTimeout(resolve,ms))
async function until(fn, timeout=15000) {
    const end=Date.now()+timeout
    let error
    while(Date.now()<end) {
        try { const result=await fn(); if(result) return result } catch(e) { error=e }
        await delay(150)
    }
    throw new Error("Browser initialization timed out: "+(error??"no result"))
}

// Runs in the actual production bundle, not a second implementation of the simulator.
async function exerciseSimulator() {
    const editor=window.Logic.singleton
    const check=(condition,message)=>{if(!condition)throw new Error(message)}
    const orientations=["e","s","w","n"]
    const values=[1,2,4,32,128,150,105,0,255]
    const word=(n,w)=>n.toString(2).padStart(w,"0")
    const bits=(n,w)=>Array.from({length:w},(_,i)=>Boolean(n & (1<<i)))
    const binary=arr=>[...arr].reverse().map(v=>v===true?"1":v===false?"0":v).join("")
    const eq=(actual,expected,msg)=>check(JSON.stringify(actual)===JSON.stringify(expected),msg+" expected "+JSON.stringify(expected)+" got "+JSON.stringify(actual))
    const ids=(start,w)=>Array.from({length:w},(_,i)=>start+i)
    const wire=(from,to,bus=false)=>from.map((id,i)=>[id,to[i],{propagationDelay:0,...(bus?{bus:true}:{})}])
    const load=async data=>{
        editor.setPartialOptions({propagationDelay:0,animateWires:false})
        editor.replaceWorkspaceCircuit({v:8,opts:{propagationDelay:0,animateWires:false},...structuredClone(data)})
        editor.recalcPropagateAndDrawIfNeeded(true)
        await editor.waitForPropagation()
    }
    const settle=()=>editor.recalcPropagateAndDrawIfNeeded(true)
    const get=id=>{const c=editor.components.get(id);check(c,"missing component "+id);return c}
    const groups=c=>[...c.inputGroups.values(),...c.outputGroups.values()]
    const verifyGroup=(g,label)=>{
        const ns=g.nodes
        if(ns.length<2||ns.every(n=>n.posX===ns[0].posX&&n.posY===ns[0].posY))return
        const axis=ns.every(n=>n.posX===ns[0].posX)?"posY":"posX"
        for(let i=1;i<ns.length;i++)check(ns[i-1][axis]>ns[i][axis],label+" "+g.name+" invalid bit order at "+i)
        const coords=ns.map(n=>[n.posXInParentTransform-cpos(g.parent,"posX"),n.posYInParentTransform-cpos(g.parent,"posY")])
        // The unrotated draw coordinates must project to exactly the hit-test coordinates.
        for(let i=0;i<ns.length;i++){
            const [x,y]=coords[i],o=g.parent.orient
            const [rx,ry]=o==="e"?[x,y]:o==="w"?[-x,-y]:o==="s"?[-y,x]:[y,-x]
            eq([ns[i].posX,ns[i].posY],[Math.round(g.parent.posX+rx),Math.round(g.parent.posY+ry)],label+" mismatched canvas and hit test")
        }
    }
    function cpos(c,k){return c[k]}
    let combinations=0
    for(const w of [2,4,8,16]){
        const a=ids(10,w),si=ids(40,w),so=ids(70,w),mi=ids(100,w),mo=ids(130,w),pi=ids(160,w),po=ids(190,w),ci=ids(220,w),co=ids(250,w),y=ids(280,w),k=ids(310,w)
        const data={components:{
            A:{type:"in",pos:[100,100],bits:w,id:a,val:word(1,w)},
            K:{type:"in",pos:[100,400],bits:w,id:k,val:word(Math.min(4,2**w-1),w),isConstant:true},
            S:{type:"bus-splitter",pos:[300,100],bits:w,in:si,out:so},
            M:{type:"bus-merger",pos:[500,100],bits:w,in:mi,out:mo},
            P:{type:"probe",pos:[700,100],bits:w,in:pi,out:po},
            C:{type:"bus-converter",pos:[900,100],from:w,to:w,offset:0,in:ci,out:co},
            Y:{type:"out",pos:[1100,100],bits:w,id:y}
        },wires:[...wire(a,si,true),...wire(so,mi),...wire(mo,pi,true),...wire(po,ci,true),...wire(co,y,true)]}
        await load(data)
        const names=Object.keys(data.components)
        const baseline=Object.fromEntries(names.map(id=>[id,[...get(id).allNodes()].map(n=>n.id)]))
        const wireIds=()=>editor.linkMgr.wires.map(v=>[v.startNode.id,v.endNode.id]).sort((a,b)=>a[0]-b[0]||a[1]-b[1])
        const before=wireIds()
        eq(before.length,5*w,"initial wires")
        for(const [index,o] of orientations.entries()){
            names.forEach((id,i)=>get(id).doSetOrient(orientations[(index+i)%4]))
            settle()
            for(const id of names){
                eq([...get(id).allNodes()].map(n=>n.id),baseline[id],id+" rotation changed node IDs")
                for(const g of groups(get(id)))verifyGroup(g,id)
            }
            eq(wireIds(),before,"rotation changed connections")
            for(const n of values.map(n=>n%(2**w))){
                get("A").setValue(bits(n,w));settle()
                for(const id of ["S","M","P","C","Y"])eq(binary(get(id).value),word(n,w),id+" width "+w+" orientation "+o)
                eq(get("P").busTooltipValues.source,word(n,w),"probe tooltip")
                combinations++
            }
        }
        const saved=JSON.parse(JSON.stringify(editor.save()))
        await load(saved)
        eq(wireIds(),before,"save/reload changed connections")
        for(const id of names)eq([...get(id).allNodes()].map(n=>n.id),baseline[id],id+" save/reload changed IDs")
        eq(binary(get("K").value),word(Math.min(4,2**w-1),w),"constant save/reload")
        eq(binary(get("Y").value),word(255%(2**w),w),"value save/reload")
    }

    // An old v8 export with logical compact reversal nested in another component.
    const w=8
    const child={id:"legacy",caption:"Legacy reversal",circuit:{
        components:{A:{type:"in",name:"A",pos:[100,100],bits:w,id:ids(1,w)},
                    Y:{type:"out",name:"Y",pos:[300,100],bits:w,id:ids(20,w)}},
        wires:wire(ids(1,w),ids(20,w))
    },pinLayout:[{id:"A",side:"w",bus:true,busBitOrder:"msb-first",bitOrder:"lsb-first"},{id:"Y",side:"e",bus:false,bitOrder:"lsb-first"}]}
    const outer={id:"outer",caption:"Nested",circuit:{
        components:{A:{type:"in",name:"A",pos:[100,100],bits:w,id:ids(1,w)},
                    X:{type:"custom-legacy",pos:[300,100],in:ids(20,w),out:ids(40,w)},
                    Y:{type:"out",name:"Y",pos:[500,100],bits:w,id:ids(60,w)}},
        wires:[...wire(ids(1,w),ids(20,w),true),...wire(ids(40,w),ids(60,w))]
    },pinLayout:[{id:"A",side:"n",bus:false,bitOrder:"lsb-first"},{id:"Y",side:"s",bus:false,bitOrder:"lsb-first"}]}
    const nested={defs:[child,outer],components:{
        A:{type:"in",name:"A",pos:[100,100],bits:w,id:ids(100,w),val:"00000100"},
        X:{type:"custom-outer",pos:[400,100],in:ids(120,w),out:ids(140,w)},
        Y:{type:"out",name:"Y",pos:[700,100],bits:w,id:ids(160,w)}
    },wires:[...wire(ids(100,w),ids(120,w)),...wire(ids(140,w),ids(160,w))]}
    await load(nested)
    for(const o of orientations){
        get("X").doSetOrient(o);settle()
        for(const g of groups(get("X")))verifyGroup(g,"custom")
        eq(binary(get("Y").value),"00100000","legacy nested reversal")
        eq(binary(get("X").components.get("X").components.get("A").value),"00100000","internal nested state")
    }
    const sandbox=editor.factory.createComponentTestSandbox(get("X"))
    const input=sandbox.components.find(c=>c.ref==="A"),output=sandbox.components.find(c=>c.ref==="Y")
    input.setValue(bits(4,8));input.propagateCurrentValue();sandbox.settle()
    sandbox.assertValid()
    eq(binary(output.value),binary(get("Y").value),"development sandbox and live instance differ")
    const persisted=JSON.parse(JSON.stringify(editor.save()))
    const def=persisted.defs.find(d=>d.id==="legacy")
    eq(def.pinLayout[0].busBitOrder,"msb-first","legacy mapping discarded")
    eq(def.pinLayout[0].bitOrder,"lsb-first","legacy appearance metadata discarded")
    await load(persisted)
    eq(binary(get("Y").value),"00100000","nested save/reload")
    // Rebuilding a custom instance after changing its appearance must reconnect by logical lane.
    const edited=get("X")
    editor.setEditorRoot(edited)
    edited.draftPinLayout=edited.draftPinLayout.map(pin=>({...pin,side:pin.side==="n"?"w":"e",bus:true}))
    await editor.finishCustomComponentEditor(edited)
    settle()
    eq(editor.linkMgr.wires.length,16,"appearance rebuild lost wires")
    eq(binary(get("Y").value),"00100000","appearance rebuild changed logical mapping")
    // Explicit reversal survives switching from a compact bus to expanded pins.
    const expanded=structuredClone(nested)
    expanded.defs[0].pinLayout[0].bus=false
    expanded.defs[0].pinLayout[0].reverseBits=true
    await load(expanded)
    eq(binary(get("Y").value),"00100000","explicit expanded reversal")
    const explicitDirect=structuredClone(expanded)
    explicitDirect.defs[0].pinLayout[0].reverseBits=false
    await load(explicitDirect)
    eq(binary(get("Y").value),"00000100","explicit mapping overrides legacy field")

    // A real 16-input 8-bit OR built from the simulator's native bitwise gates.
    let cursor=0
    const take=()=>{const r=ids(cursor,8);cursor+=8;return r}
    const components={},wires=[]
    let acc
    for(let i=0;i<16;i++){
        const out=take(),id="I"+i
        components[id]={type:"in",pos:[100,100+i*180],orient:orientations[i%4],bits:8,id:out,val:word(i===0?1:i===8?4:0,8)}
        if(acc===undefined){acc=out;continue}
        const a=take(),b=take(),y=take(),gate="G"+i
        components[gate]={type:"or-array",bits:8,pos:[400+i*100,200+i*150],orient:orientations[(i+1)%4],in:[...a,...b],out:y}
        wires.push(...wire(acc,a),...wire(out,b))
        acc=y
    }
    const out=take()
    components.Y={type:"out",pos:[2100,2300],bits:8,id:out,orient:"w"}
    wires.push(...wire(acc,out))
    await load({components,wires})
    eq(binary(get("I0").value),"00000001","OR A")
    eq(binary(get("I8").value),"00000100","OR I")
    eq(binary(get("Y").value),"00000101","16-input OR result")
    for(let i=1;i<16;i++)for(const g of groups(get("G"+i)))verifyGroup(g,"OR gate "+i)
    // Real metadata roundtrip, UI creation/annotation and electrical non-interference.
    await load({components:{
        A:{type:"in",pos:[100,100],bits:8,id:ids(1,8),val:"01000001"},
        P:{type:"probe",pos:[300,100],bits:8,in:ids(20,8),out:ids(40,8)},
        Y:{type:"out",pos:[500,100],bits:8,id:ids(60,8)}
    },wires:[...wire(ids(1,8),ids(20,8),true),...wire(ids(40,8),ids(60,8),true)]})
    const initial=JSON.parse(JSON.stringify(editor.save()))
    const isa=await (await fetch("/examples/isa/course-cpu.json")).json()
    const pg=get("P").inputs._all[0].group.name
    const annotation={path:["P"],direction:"in",group:"group:"+pg,width:8,type:"instruction",inline:true}
    const metadata={schema:1,architectures:[isa.architecture],types:[{id:"instruction",name:"Instruction",description:"",kind:"isa",architecture:isa.architecture.id}],annotations:[annotation]}
    editor.setArchitectureProject(metadata);settle()
    eq(binary(get("Y").value),"01000001","metadata changed electrical output")
    const serialized=JSON.parse(JSON.stringify(editor.save()))
    eq(serialized.architectureProject,metadata,"metadata not serialized")
    eq(serialized.components,initial.components,"metadata changed component JSON")
    eq(serialized.wires,initial.wires,"metadata changed wiring")
    await load(serialized)
    eq(editor.architectureProject,metadata,"metadata not restored")
    get("P").doSetOrient("s");settle()
    eq(binary(get("Y").value),"01000001","rotation and metadata changed value")
    editor.openArchitectureWorkbench()
    const dialog=editor.html.rootDiv.querySelector(".arch-dialog")
    check(dialog?.open,"workbench did not open")
    const click=(selector,text)=>{const b=[...dialog.querySelectorAll(selector)].find(e=>e.textContent.trim()===text);check(b,"missing control "+text);b.click()}
    click(".arch-nav button","ISA")
    check(dialog.querySelector(".arch-bitstrip .arch-bit"),"visual field editor missing")
    click(".arch-nav button",[...dialog.querySelectorAll(".arch-nav button")][2].textContent)
    check(dialog.querySelector(".arch-content").textContent.includes("ADD R0, R1"),"live ISA annotation missing")
    click(".arch-nav button",[...dialog.querySelectorAll(".arch-nav button")][1].textContent)
    const add=[...dialog.querySelectorAll(".arch-sidebar button")].find(b=>b.textContent.startsWith("+"))
    check(add,"semantic creation missing");add.click()
    check(dialog.querySelector(".arch-primary").disabled===false,"new semantic type should be valid")
    dialog.querySelector(".arch-primary").click()
    check(!dialog.open,"save did not close workbench")
    eq(editor.architectureProject.types.length,2,"UI type creation not persisted")
    eq(binary(get("Y").value),"01000001","UI edit changed electrical output")
    await load(initial)
    eq(editor.architectureProject,{schema:1,architectures:[],types:[],annotations:[]},"old project inherited prior metadata")
    return {combinations,nested:true,sandbox:true,or16:true,workbench:true}
}

/** Check what the user can actually read, not only whether a text node exists. */
async function exerciseISAResults(evaluate, call) {
    await call("Emulation.setDeviceMetricsOverride",{width:1280,height:720,deviceScaleFactor:1,mobile:false})
    const setup=theme=>{
        const editor=window.Logic.singleton
        editor.setThemePreference(theme)
        editor.setArchitectureProject({schema:1,architectures:[{
            id:"add-repro",name:"ADD regression",description:"",version:"1",wordBits:8,addressUnitBits:8,
            registers:{"00":"R0","01":"R1","10":"R2","11":"R3"},flags:{},instructions:[{
                id:"add",name:"ADD",bits:8,syntax:"ADD {A}, {B}",description:"Addition",priority:0,conditions:[],fields:[
                    {name:"opcode",offset:0,width:4,fixed:"0100"},
                    {name:"A",offset:4,width:2,register:true},
                    {name:"B",offset:6,width:2,register:true}
                ]
            }]
        }],types:[],annotations:[]})
        editor.openArchitectureWorkbench()
    }
    const controlPoint=(kind,name)=>{
        const d=window.Logic.singleton.html.rootDiv.querySelector(".arch-dialog[open]")
        if(!d)throw Error("No workbench")
        const node=kind==="button"?[...d.querySelectorAll("button")].find(b=>name.includes(b.textContent.trim())):
            [...d.querySelectorAll("label")].find(l=>name.includes(l.querySelector("span")?.textContent))?.querySelector("input")
        if(!node)throw Error("Missing "+kind+" "+name)
        node.scrollIntoView({block:"center",inline:"nearest"})
        const r=node.getBoundingClientRect()
        return {x:r.x+r.width/2,y:r.y+r.height/2}
    }
    const click=async(kind,names)=>{
        const p=await evaluate("("+controlPoint.toString()+")("+JSON.stringify(kind)+","+JSON.stringify(names)+")")
        await call("Input.dispatchMouseEvent",{type:"mousePressed",x:p.x,y:p.y,button:"left",clickCount:1})
        await call("Input.dispatchMouseEvent",{type:"mouseReleased",x:p.x,y:p.y,button:"left",clickCount:1})
    }
    const fill=async(names,value)=>{
        await click("input",names)
        await call("Input.dispatchKeyEvent",{type:"keyDown",key:"a",code:"KeyA",modifiers:2,windowsVirtualKeyCode:65})
        await call("Input.dispatchKeyEvent",{type:"keyUp",key:"a",code:"KeyA",modifiers:2,windowsVirtualKeyCode:65})
        await call("Input.insertText",{text:value})
    }
    const inspect=()=>{
        const d=window.Logic.singleton.html.rootDiv.querySelector(".arch-dialog[open]")
        const results=[...d.querySelectorAll("pre.arch-result")]
        function luminance(color){
            const parts=color.match(/[\d.]+/g).slice(0,3).map(Number).map(n=>n/255).map(n=>n<=.04045?n/12.92:((n+.055)/1.055)**2.4)
            return .2126*parts[0]+.7152*parts[1]+.0722*parts[2]
        }
        const report=el=>{
            const style=getComputedStyle(el)
            const a=luminance(style.color),b=luminance(style.backgroundColor)
            const contrast=(Math.max(a,b)+.05)/(Math.min(a,b)+.05)
            const range=document.createRange();range.selectNodeContents(el)
            const rects=[...range.getClientRects()].filter(r=>r.width>0&&r.height>0)
            const clips=[]
            for(let parent=el;parent;parent=parent.parentElement){
                const s=getComputedStyle(parent)
                if(["hidden","auto","scroll","clip"].includes(s.overflowY)||["hidden","auto","scroll","clip"].includes(s.overflowX))clips.push(parent.getBoundingClientRect())
            }
            const visible=rects.length>0&&rects.every(r=>r.left>=0&&r.top>=0&&r.right<=innerWidth+1&&r.bottom<=innerHeight+1&&clips.every(c=>r.top>=c.top-1&&r.bottom<=c.bottom+1&&r.left>=c.left-1&&r.right<=c.right+1)&&el.contains(el.getRootNode().elementFromPoint(r.left+r.width/2,r.top+r.height/2)))
            return {text:el.textContent,color:style.color,background:style.backgroundColor,contrast:Number(contrast.toFixed(2)),visible,display:style.display,visibility:style.visibility,opacity:style.opacity}
        }
        const stream=[...d.querySelectorAll("label")].find(l=>["Flux binaire MSB-first","MSB-first binary stream"].includes(l.querySelector("span")?.textContent))?.querySelector("input")?.value
        return {stream,results:results.map(report)}
    }
    const report=[]
    for(const theme of ["light","dark"]){
        await evaluate("("+setup.toString()+")("+JSON.stringify(theme)+")")
        const original=await evaluate(`(() => {const d=window.Logic.singleton.html.rootDiv.querySelector(".arch-dialog[open]");const pre=d.querySelectorAll("pre.arch-result");window.__isaResultNodes=[...pre];return pre.length})()`)
        assert.equal(original,2,theme+" persistent output regions")
        await fill(["A"],"R2")
        await fill(["B"],"R1")
        await click("button",["Encoder","Encode"])
        await delay(150)
        const encoded=await evaluate("("+inspect.toString()+")()")
        await click("button",["Décoder","Decode"])
        await delay(150)
        const decoded=await evaluate("("+inspect.toString()+")()")
        const stable=await evaluate(`(() => {const d=window.Logic.singleton.html.rootDiv.querySelector(".arch-dialog[open]");return [...d.querySelectorAll("pre.arch-result")].every((n,i)=>n===window.__isaResultNodes[i])})()`)
        await fill(["Flux binaire MSB-first","MSB-first binary stream"],"0100 00 01")
        await click("button",["Décoder","Decode"])
        await delay(150)
        const changed=await evaluate("("+inspect.toString()+")()")
        await fill(["Flux binaire MSB-first","MSB-first binary stream"],"11111111")
        await click("button",["Décoder","Decode"])
        await delay(150)
        const unknown=await evaluate("("+inspect.toString()+")()")
        await fill(["B"],"R9")
        await click("button",["Encoder","Encode"])
        await delay(150)
        const invalid=await evaluate("("+inspect.toString()+")()")
        report.push({theme,encoded,decoded,stable,changed,unknown,invalid})
        await evaluate('window.Logic.singleton.html.rootDiv.querySelector(".arch-dialog[open]").close(); true')
        await delay(50)
    }
    console.log("ISA visibility diagnostics "+JSON.stringify(report))
    const readable=r=>r&&r.visible&&r.contrast>=4.5&&r.display!=="none"&&r.visibility==="visible"&&Number(r.opacity)>0
    for(const {theme,encoded,decoded,stable,changed,unknown,invalid} of report){
        assert.ok(stable,theme+" encoder/decoder replaced result DOM")
        assert.ok(readable(changed.results.find(r=>r.text.includes("ADD R0, R1"))),theme+" manual stream edit not readable")
        assert.ok(readable(unknown.results.find(r=>r.text.includes("Unknown instruction"))),theme+" decode error not readable")
        assert.ok(readable(invalid.results.find(r=>r.text.includes("Error:"))),theme+" encoding error not readable")
        assert.equal(encoded.stream,"01001001",theme+" encoded stream")
        const enc=encoded.results.find(r=>r.text.includes("01001001 · 0x49"))
        const dec=encoded.results.find(r=>r.text.includes("ADD R2, R1"))
        const manual=decoded.results.find(r=>r.text.includes("ADD R2, R1"))
        assert.ok(readable(enc),theme+" encoding not readable: "+JSON.stringify(enc))
        assert.ok(readable(dec),theme+" automatic decoding not readable: "+JSON.stringify(dec))
        assert.ok(readable(manual),theme+" manual decoding not readable: "+JSON.stringify(manual))
        const expected=["ADD R2, R1","ok · 8 bits","opcode: 0100 — 4","A: 10 — R2","B: 01 — R1","Addition"]
        for(const output of [dec,manual]){
            assert.deepEqual(output.text.split("\n"),expected,theme+" actual multiline decoding")
            assert.ok(!output.text.includes("\\n"),theme+" literal newline escape")
        }
        assert.equal(changed.stream,"01000001",theme+" whitespace normalization")
        assert.equal(unknown.results.find(r=>r.text.includes("Unknown instruction")).text,"Unknown instruction\nunknown · 0 bits",theme+" multiline unknown instruction")
    }
}

test("production browser: actual lane geometry, live wiring, legacy JSON and nested test sandbox", {timeout:90000}, async t=>{
    if(!chrome || !existsSync(join(root,"index-dist.html"))) {
        if(process.env.CI) throw new Error("CI requires Chrome and npm run bundle for the runtime regression")
        t.skip("Requires Chrome (or CHROME_BIN) and npm run bundle")
        return
    }
    const profile=await mkdtemp(join(tmpdir(),"logica-browser-"))
    const server=createServer(async(req,res)=>{
        try{
            const path=resolve(root,"."+decodeURIComponent(new URL(req.url,"http://localhost").pathname))
            if(!path.startsWith(resolve(root)+sep)){res.writeHead(403);res.end();return}
            const bytes=await readFile(path)
            const mime={".html":"text/html",".js":"text/javascript",".css":"text/css",".svg":"image/svg+xml",".png":"image/png",".json":"application/json"}[extname(path)]??"application/octet-stream"
            res.writeHead(200,{"Content-Type":mime});res.end(bytes)
        }catch{res.writeHead(404);res.end()}
    })
    await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve))
    const proc=spawn(chrome,["--headless=new","--no-sandbox","--disable-dev-shm-usage","--disable-gpu","--remote-debugging-port=0","--remote-allow-origins=*","--user-data-dir="+profile,"about:blank"],{stdio:"ignore"})
    let ws
    t.after(async()=>{ws?.close();proc.kill();server.closeAllConnections();server.close();await delay(200);await rm(profile,{recursive:true,force:true,maxRetries:5,retryDelay:100})})
    const port=await until(async()=>Number((await readFile(join(profile,"DevToolsActivePort"),"utf8")).split("\n")[0]))
    const target=await until(async()=>(await (await fetch("http://127.0.0.1:"+port+"/json/list")).json()).find(x=>x.type==="page"))
    ws=new WebSocket(target.webSocketDebuggerUrl)
    await new Promise((resolve,reject)=>{ws.addEventListener("open",resolve,{once:true});ws.addEventListener("error",reject,{once:true})})
    let serial=0
    const pending=new Map()
    ws.addEventListener("message",e=>{
        const msg=JSON.parse(e.data)
        if(!msg.id)return
        const callbacks=pending.get(msg.id)
        if(!callbacks)return
        pending.delete(msg.id)
        if(msg.error)callbacks.reject(new Error(JSON.stringify(msg.error)))
        else callbacks.resolve(msg.result)
    })
    function call(method,params={}){
        return new Promise((resolve,reject)=>{const id=++serial;pending.set(id,{resolve,reject});ws.send(JSON.stringify({id,method,params}))})
    }
    async function evaluate(expression){
        const result=await call("Runtime.evaluate",{expression,returnByValue:true,awaitPromise:true})
        if(result.exceptionDetails)throw new Error(result.exceptionDetails.exception?.description??result.exceptionDetails.text)
        return result.result.value
    }
    await call("Page.navigate",{url:"http://127.0.0.1:"+server.address().port+"/index-dist.html"})
    await until(()=>evaluate("document.readyState === 'complete' && !!window.Logic?.singleton?.html?.mainCanvas"))
    const result=await evaluate("("+exerciseSimulator.toString()+")()")
    assert.deepEqual(result,{combinations:144,nested:true,sandbox:true,or16:true,workbench:true})
    await exerciseISAResults(evaluate,call)
})
