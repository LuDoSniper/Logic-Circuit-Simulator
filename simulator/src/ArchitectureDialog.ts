import { annotationKey, builtins, decode, emptyArchitectureProject, encode, hexValue, interpret, readProject, validateArchitecture, validateProject, type Architecture, type ArchitectureProject, type Field, type Instruction, type SemanticType } from "./Architecture"
import { listSignals, resolveSignal, signalBits, signalLabel } from "./SignalSemantics"
import type { LogicEditor } from "./LogicEditor"
import { Probe } from "./components/Probe"
import { getLang } from "./strings"

const tr=(fr:string,en:string)=>getLang()==="fr"?fr:en
function el<K extends keyof HTMLElementTagNameMap>(tag:K,text="",cls=""):HTMLElementTagNameMap[K]{
    const e=document.createElement(tag);e.textContent=text;if(cls)e.className=cls;return e
}
const uid=()=> "id-"+(globalThis.crypto?.randomUUID?.()??Math.random().toString(36).slice(2))
function btn(text:string,fn:()=>void,cls=""){const b=el("button",text,cls);b.type="button";b.onclick=fn;return b}
// Keep the focused text control and neighboring buttons mounted during text edits.
let textEdit=false
function textChange(fn:()=>void){textEdit=true;try{fn()}finally{textEdit=false}}
function input(value:string,change:(v:string)=>void,type="text"){const e=el("input");e.type=type;e.value=value;e.onchange=()=>textChange(()=>change(e.value));return e}
function area(value:string,change:(v:string)=>void){const e=el("textarea");e.value=value;e.onchange=()=>textChange(()=>change(e.value));return e}
function num(value:number,change:(v:number)=>void,min=0,max=256){const e=input(String(value),v=>change(Number(v)),"number");e.min=String(min);e.max=String(max);e.step="1";return e}
function check(value:boolean,change:(v:boolean)=>void){const e=el("input");e.type="checkbox";e.checked=value;e.onchange=()=>change(e.checked);return e}
function select(items:[string,string][],value:string,change:(v:string)=>void){
    const e=el("select")
    for(const [id,title] of items){const opt=el("option",title);opt.value=id;e.append(opt)}
    e.value=value;e.onchange=()=>change(e.value);return e
}
function label(title:string,control:HTMLElement){const e=el("label","", "arch-field");e.append(el("span",title),control);return e}
function row(...children:HTMLElement[]){const e=el("div","","arch-row");e.append(...children);return e}
function download(name:string,data:unknown){const u=URL.createObjectURL(new Blob([JSON.stringify(data,null,2)],{type:"application/json"}));const a=el("a");a.href=u;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(u),1000)}
function newArchitecture():Architecture{return {id:uid(),name:tr("Nouvelle architecture","New architecture"),description:"",version:"1.0",wordBits:8,addressUnitBits:8,registers:{},flags:{},instructions:[]}}
function newInstruction(bits:number):Instruction{return {id:uid(),name:"NOP",description:"",syntax:"NOP",bits,priority:0,fields:[{name:"opcode",offset:0,width:bits,fixed:"0".repeat(bits)}],conditions:[]}}

export function openArchitectureDialog(editor:LogicEditor,onClose:()=>void){
    let draft=structuredClone(editor.architectureProject)
    const source=editor.architectureProject
    let archId=draft.architectures[0]?.id??"", insId="",typeId=draft.types[0]?.id??"",tab="isa",query="",selectedSignal=""
    let decodeWord="",encodeValues:Record<string,string>={},encoded="", encodeError=""
    const dialog=el("dialog","","arch-dialog"),header=el("header","","arch-header"),nav=el("nav","","arch-nav")
    const content=el("main","","arch-content"),status=el("div","","arch-status"),footer=el("footer","","arch-footer")
    const errors=el("div","","arch-errors")
    const info=el("div")
    info.append(el("small","LOGICA / WORKBENCH"),el("h2",tr("Architectures programmables","Programmable architectures")),el("p",tr("Métadonnées déclaratives · aucune exécution logicielle du CPU","Declarative metadata · no software CPU execution")))
    header.append(info,btn("×",()=>dialog.close(),"arch-close"))
    const refreshErrors=()=>{
        const list=validateProject(draft)
        errors.replaceChildren()
        if(list.length){errors.append(el("strong",tr("Définition invalide","Invalid definition")+" ("+list.length+")"));for(const msg of list.slice(0,20))errors.append(el("div",msg))}
        status.textContent=draft.architectures.length+" ISA · "+draft.types.length+" "+tr("types","types")+" · "+draft.annotations.length+" "+tr("liaisons","bindings")
        apply.disabled=list.length>0
    }
    let refreshVisual=()=>{}
    const change=(fn:()=>void)=>{fn();if(textEdit){refreshErrors();refreshVisual()}else render()}
    function fileImport(action:(data:unknown)=>void){
        const f=el("input");f.type="file";f.accept=".json,application/json"
        f.onchange=async()=>{try{const file=f.files?.[0];if(!file)return;if(file.size>2_000_000)throw Error("File too large");action(JSON.parse(await file.text()));render()}catch(e){void editor.appAlert(String(e))}}
        f.click()
    }
    const apply=btn(tr("Enregistrer dans le projet","Save to project"),()=>{
        try{
            if(editor.architectureProject!==source)throw Error(tr("Le projet a changé. Rouvrez l’atelier.","Project changed. Reopen the workbench."))
            editor.setArchitectureProject(readProject(draft));dialog.close()
        }catch(e){void editor.appAlert(String(e))}
    },"arch-primary")
    footer.append(status,btn(tr("Importer atelier","Import workbench"),()=>fileImport(data=>{
        if(!confirm(tr("Remplacer les métadonnées de cet atelier ? Le circuit reste intact.","Replace this workbench metadata? Circuit stays intact.")))return
        draft=readProject(data);archId=draft.architectures[0]?.id??"";typeId=draft.types[0]?.id??"";insId="";selectedSignal=""
    })),btn(tr("Exporter atelier","Export workbench"),()=>download("logica-workbench.json",draft)),btn(tr("Annuler","Cancel"),()=>dialog.close()),apply)
    dialog.append(header,nav,content,errors,footer)
    dialog.addEventListener("keydown",e=>e.stopPropagation())
    dialog.addEventListener("close",()=>{dialog.remove();onClose()},{once:true})
    editor.html.rootDiv.append(dialog);dialog.showModal()

    function mappings(host:HTMLElement,values:Record<string,string>,title:string,defaultKey:string,changeMap:(map:Record<string,string>)=>void){
        const section=el("section","","arch-section")
        section.append(el("h3",title))
        const entries=Object.entries(values)
        const update=(i:number,key:string,value:string)=>{
            const next=entries.slice();next[i]=[key,value]
            if(new Set(next.map(([k])=>k)).size!==next.length){void editor.appAlert(tr("Clé déjà utilisée","Duplicate key"));render();return}
            change(()=>{entries[i]=[key,value];changeMap(Object.fromEntries(entries))})
        }
        entries.forEach(([key,value],i)=>section.append(row(input(key,k=>update(i,k,entries[i][1])),input(value,v=>update(i,entries[i][0],v)),btn("×",()=>change(()=>changeMap(Object.fromEntries(entries.filter((_,j)=>i!==j))))))))
        section.append(btn("+ "+tr("Entrée","Entry"),()=>change(()=>{
            let key=defaultKey,n=0
            while(Object.prototype.hasOwnProperty.call(values,key))key=defaultKey==="0"?(++n).toString(2):defaultKey+(++n)
            changeMap(Object.fromEntries([...entries,[key,tr("Nom","Name")]]))
        })))
        host.append(section)
    }
    function instructionFields(host:HTMLElement,fields:Field[],getWidth:()=>number,semantic=false){
        const strip=el("div","","arch-bitstrip")
        const drawStrip=()=>{
        strip.replaceChildren()
        const width=getWidth()
        for(let i=0;i<Math.min(256,Math.max(1,width));i++){
            const f=fields.find(f=>i>=f.offset&&i<f.offset+f.width)
            const cell=el("div",f?.fixed?.[i-f.offset]??(f?"·":"?"),"arch-bit "+(!f?"unassigned":f.reserved?"reserved":f.fixed!==undefined?"fixed":"variable"))
            cell.title=(width-1-i)+" · "+(f?.name??tr("Non attribué","Unassigned"))
            cell.append(el("small",String(width-1-i)));strip.append(cell)
        }
        }
        drawStrip();refreshVisual=drawStrip
        host.append(strip,el("p",tr("Décalage depuis le MSB (0 = premier bit). Bleu : fixe, violet : opérande, gris : réservé.","Offset from MSB (0 = first bit). Blue: fixed, violet: operand, grey: reserved."),"arch-muted"))
        const table=el("div","","arch-fields")
        fields.forEach((f,i)=>{
            const set=(patch:Partial<Field>)=>change(()=>Object.assign(f,patch))
            const item=el("div","","arch-fieldcard")
            item.append(row(label(tr("Nom","Name"),input(f.name,v=>set({name:v}))),label(tr("Décalage","Offset"),num(f.offset,v=>set({offset:v}))),label(tr("Bits","Bits"),num(f.width,v=>set({width:v}),1)),btn("×",()=>change(()=>fields.splice(i,1)))))
            if(!semantic)item.append(row(label(tr("Nature","Kind"),select([["variable",tr("Opérande","Operand")],["fixed",tr("Fixe / opcode","Fixed / opcode")],["reserved",tr("Réservé","Reserved")]],f.reserved?"reserved":f.fixed!==undefined?"fixed":"variable",v=>set({reserved:v==="reserved",fixed:v==="variable"?undefined:"0".repeat(Math.max(1,Math.min(256,f.width)))}))),label(tr("Bits fixes","Fixed bits"),input(f.fixed??"",v=>set({fixed:v||undefined}))),label(tr("Registre","Register"),check(!!f.register,v=>set({register:v})))))
            item.append(row(label(tr("Signé","Signed"),check(!!f.signed,v=>set({signed:v}))),label(tr("Description","Description"),input(f.description??"",v=>set({description:v})))))
            if(semantic){const sf=f as Field & {interpretation?:string};item.append(label(tr("Interprétation du champ","Field interpretation"),select([["",tr("Entier par défaut","Default integer")],...typeOptions()],sf.interpretation??"",v=>change(()=>{sf.interpretation=v||undefined}))))}
            table.append(item)
        })
        host.append(table,btn("+ "+tr("Champ","Field"),()=>change(()=>{
            const start=fields.reduce((n,f)=>Math.max(n,f.offset+f.width),0)
            fields.push({name:"field"+fields.length,offset:Math.min(255,start),width:Math.max(1,Math.min(256-start,getWidth()-start))})
        })))
    }
    function typeOptions():[string,string][] {return [...builtins.map(k=>[k,k] as [string,string]),...draft.types.map(t=>[t.id,t.name] as [string,string])]}
    function renderISA(){
        const a=draft.architectures.find(a=>a.id===archId)
        const sidebar=el("aside","","arch-sidebar"),body=el("section","","arch-body")
        sidebar.append(el("h3","ISA"))
        for(const arch of draft.architectures)sidebar.append(btn(arch.name,()=>change(()=>{archId=arch.id;insId="";encodeValues={};encoded=""}),arch.id===archId?"active":""))
        sidebar.append(btn("+ "+tr("Architecture","Architecture"),()=>change(()=>{const a=newArchitecture();draft.architectures.push(a);archId=a.id;insId=""})),btn(tr("Importer ISA","Import ISA"),()=>fileImport(data=>{
            const envelope=data as {schema?:unknown,architecture?:unknown}
            if(envelope?.schema!==1)throw Error("Invalid ISA schema version")
            const err=validateArchitecture(envelope.architecture)
            if(err.length)throw Error(err.join("\n"))
            const a=structuredClone(envelope.architecture as Architecture)
            if(draft.architectures.some(x=>x.id===a.id))a.id=uid()
            draft.architectures.push(a);archId=a.id;insId=""
        })))
        content.append(sidebar,body)
        if(!a){body.append(el("h3",tr("Créez ou importez une architecture","Create or import an architecture")),el("p",tr("Les circuits existants restent indépendants de cet atelier.","Existing circuits remain independent of this workbench.")));return}
        body.append(row(el("h3",a.name),btn(tr("Dupliquer","Duplicate"),()=>change(()=>{const copy=structuredClone(a);copy.id=uid();copy.name+=" (copy)";draft.architectures.push(copy);archId=copy.id;insId=""})),btn(tr("Exporter ISA","Export ISA"),()=>download(a.id+".isa.json",{schema:1,architecture:a})),btn(tr("Supprimer","Delete"),()=>{if(confirm(tr("Supprimer cette ISA ?","Delete this ISA?")))change(()=>{draft.architectures=draft.architectures.filter(x=>x!==a);archId=draft.architectures[0]?.id??"";insId=""})})))
        const set=(patch:Partial<Architecture>)=>change(()=>Object.assign(a,patch))
        body.append(row(label(tr("Nom","Name"),input(a.name,v=>set({name:v}))),label("Version",input(a.version,v=>set({version:v}))),label(tr("Mot (bits)","Word (bits)"),num(a.wordBits,v=>set({wordBits:v}),1)),label(tr("Unité adressable (bits)","Address unit (bits)"),num(a.addressUnitBits,v=>set({addressUnitBits:v}),1))),label("Description",area(a.description,v=>set({description:v}))))
        mappings(body,a.registers,tr("Registres · code binaire → nom","Registers · binary code → name"),"0",v=>set({registers:v}))
        mappings(body,a.flags,tr("Flags · identifiant → description","Flags · ID → description"),"flag",v=>set({flags:v}))
        const split=el("div","","arch-instruction-layout"),list=el("aside","","arch-instruction-list"),editor=el("section","","arch-instruction")
        list.append(el("h3","Instructions"))
        if(!a.instructions.some(i=>i.id===insId))insId=a.instructions[0]?.id??""
        for(const i of a.instructions)list.append(btn(i.name+" · "+i.bits+"b",()=>change(()=>{insId=i.id;encodeValues={};encoded="";encodeError=""}),i.id===insId?"active":""))
        list.append(btn("+ Instruction",()=>change(()=>{const i=newInstruction(Math.min(256,Math.max(1,a.wordBits||8)));a.instructions.push(i);insId=i.id;encodeValues={}})))
        split.append(list,editor);body.append(split)
        const i=a.instructions.find(i=>i.id===insId)
        if(i){
            const setI=(patch:Partial<Instruction>)=>change(()=>{Object.assign(i,patch);encoded="";encodeError=""})
            editor.append(row(label(tr("Mnémonique","Mnemonic"),input(i.name,v=>setI({name:v}))),label(tr("Longueur (bits)","Length (bits)"),num(i.bits,v=>setI({bits:v}),1)),label(tr("Priorité","Priority"),num(i.priority,v=>setI({priority:v}),-100000,100000)),btn(tr("Dupliquer","Duplicate"),()=>change(()=>{const copy=structuredClone(i);copy.id=uid();a.instructions.push(copy);insId=copy.id})),btn(tr("Supprimer","Delete"),()=>change(()=>{a.instructions=a.instructions.filter(x=>x!==i);insId=""}))))
            editor.append(label(tr("Syntaxe · {nom_du_champ}","Syntax · {field_name}"),input(i.syntax,v=>setI({syntax:v}))),label("Description",area(i.description,v=>setI({description:v}))))
            instructionFields(editor,i.fields,()=>i.bits)
            editor.append(el("h3",tr("Conditions de décodage (ET)","Decode conditions (AND)")))
            const names=i.fields.map(f=>[f.name,f.name] as [string,string])
            for(const [index,c] of i.conditions.entries()){
                editor.append(row(select(names,c.left,v=>change(()=>{c.left=v})),select([["eq","="],["ne","≠"]],c.op,v=>change(()=>{c.op=v as "eq"|"ne"})),select([["field",tr("Champ","Field")],["literal",tr("Binaire","Binary")]],c.literal?"literal":"field",v=>change(()=>{c.literal=v==="literal";c.right=c.literal?"0":i.fields[0]?.name??""})),c.literal?input(c.right,v=>change(()=>{c.right=v})):select(names,c.right,v=>change(()=>{c.right=v})),btn("×",()=>change(()=>i.conditions.splice(index,1)))))
            }
            editor.append(btn("+ "+tr("Condition","Condition"),()=>change(()=>i.conditions.push({left:i.fields[0]?.name??"",op:"eq",right:i.fields[0]?.name??""}))))
        }

        // Test the ISA without replacing the editor DOM (and its scroll/focus state).
        const playground=el("section","","arch-playground")
        const controls=el("div","","arch-preview-grid")
        const encodePanel=el("section","","arch-preview-panel")
        const decodePanel=el("section","","arch-preview-panel")
        const results=el("div","","arch-preview-grid arch-preview-results")
        const encodeResult=el("pre","","arch-result arch-encode-result")
        const decodeResult=el("pre","","arch-result arch-decode-result")
        for(const result of [encodeResult,decodeResult]){
            result.setAttribute("role","status")
            result.setAttribute("aria-live","polite")
            result.setAttribute("aria-atomic","true")
        }
        const encOutput=el("section","","arch-preview-panel")
        encOutput.append(el("h3",tr("Résultat de l’encodage","Encoding result")),encodeResult)
        const decOutput=el("section","","arch-preview-panel")
        decOutput.append(el("h3",tr("Résultat du décodage","Decoding result")),decodeResult)
        results.append(encOutput,decOutput)
        const stream=input(decodeWord,v=>{decodeWord=v.replace(/\\s/g,"").toUpperCase()})
        const refreshEncode=()=>{
            encodeResult.textContent=encodeError||(encoded?encoded+" · "+hexValue(encoded):tr("Aucun encodage pour le moment.","No encoding yet."))
        }
        const refreshDecode=()=>{
            if(!decodeWord){
                decodeResult.textContent=tr("Saisissez un flux binaire à décoder.","Enter a binary stream to decode.")
                return
            }
            const invalid=validateArchitecture(a)
            if(invalid.length){decodeResult.textContent=invalid.join("\\n");return}
            const d=decode(a,decodeWord)
            decodeResult.textContent=[d.text,d.status+" · "+d.bits+" bits",...d.details,d.bits&&decodeWord.length>d.bits?tr("Reste : ","Remaining: ")+decodeWord.slice(d.bits):""].filter(Boolean).join("\\n")
        }
        const reveal=(result:HTMLElement)=>{
            // Show both outputs when they fit; on a very small screen prefer the requested one.
            const available=content.clientHeight
            const target=results.getBoundingClientRect().height<=available-16?results:result
            target.scrollIntoView({block:"nearest",inline:"nearest"})
        }
        encodePanel.append(el("h3",tr("Encodeur interactif","Interactive encoder")))
        if(i){
            const operands=new Map<string,HTMLInputElement>()
            for(const f of i.fields.filter(f=>f.fixed===undefined)){
                const control=input(encodeValues[f.name]??"",v=>{encodeValues[f.name]=v;encoded="";encodeError="";refreshEncode()})
                operands.set(f.name,control)
                encodePanel.append(label(f.name,control))
            }
            encodePanel.append(el("p",tr("Nombres décimaux, 0x… ou 0b… ; nom de registre pour les champs registre.","Decimal, 0x… or 0b…; register name for register fields."),"arch-muted"),btn(tr("Encoder","Encode"),()=>{
                // Read the controls themselves, including the last focused operand.
                for(const [name,control] of operands)encodeValues[name]=control.value
                try{
                    const err=validateArchitecture(a)
                    if(err.length)throw Error(err.join("\\n"))
                    encoded=encode(a,i.id,encodeValues)
                    decodeWord=encoded
                    stream.value=encoded
                    encodeError=""
                    refreshDecode()
                }catch(e){encoded="";encodeError=String(e)}
                refreshEncode()
                reveal(encodeResult)
            }))
        }else encodePanel.append(el("p",tr("Sélectionnez une instruction à encoder.","Select an instruction to encode."),"arch-muted"))
        decodePanel.append(el("h3",tr("Aperçu de décodage","Decode preview")),label(tr("Flux binaire MSB-first","MSB-first binary stream"),stream),btn(tr("Décoder","Decode"),()=>{
            decodeWord=stream.value.replace(/\\s/g,"").toUpperCase()
            stream.value=decodeWord
            refreshDecode()
            reveal(decodeResult)
        }))
        controls.append(encodePanel,decodePanel)
        playground.append(controls,results)
        body.append(playground)
        refreshEncode()
        refreshDecode()
    }
    function renderTypes(){
        const sidebar=el("aside","","arch-sidebar"),body=el("section","","arch-body")
        content.append(sidebar,body)
        sidebar.append(el("h3",tr("Types sémantiques","Semantic types")),el("p",builtins.join(" · "),"arch-muted"))
        for(const t of draft.types)sidebar.append(btn(t.name,()=>change(()=>{typeId=t.id}),t.id===typeId?"active":""))
        sidebar.append(btn("+ "+tr("Type","Type"),()=>change(()=>{const t:SemanticType={id:uid(),name:tr("Nouveau type","New type"),description:"",kind:"enum",entries:{}};draft.types.push(t);typeId=t.id})))
        const t=draft.types.find(t=>t.id===typeId)
        if(!t){body.append(el("p",tr("Créez une énumération, des champs, un masque ou un type ISA.","Create an enumeration, fields, mask or ISA type.")));return}
        const set=(patch:Partial<SemanticType>)=>change(()=>Object.assign(t,patch))
        body.append(row(label(tr("Nom","Name"),input(t.name,v=>set({name:v}))),label(tr("Genre","Kind"),select([["enum",tr("Énumération / état FSM","Enumeration / FSM state")],["fields",tr("Champs / flags","Fields / flags")],["mask",tr("Masques","Masks")],["isa","ISA"]],t.kind,v=>set({kind:v as SemanticType["kind"],entries:v==="enum"||v==="mask"?t.entries??{}:undefined,fields:v==="fields"?t.fields??[]:undefined,architecture:v==="isa"?draft.architectures[0]?.id:undefined}))),btn(tr("Supprimer","Delete"),()=>change(()=>{draft.types=draft.types.filter(x=>x!==t);typeId=draft.types[0]?.id??""}))),label("Description",area(t.description,v=>set({description:v}))))
        if(t.kind==="enum"||t.kind==="mask"){
            mappings(body,t.entries??{},tr("Bits → nom","Bits → name"),"0",v=>set({entries:v}))
            const desc=el("section","","arch-section");desc.append(el("h3",tr("Descriptions des valeurs","Value descriptions")))
            for(const [key,name] of Object.entries(t.entries??{}))desc.append(label(key+" · "+name,input(t.entryDescriptions?.[key]??"",v=>set({entryDescriptions:{...t.entryDescriptions,[key]:v}}))))
            body.append(desc)
        }
        if(t.kind==="fields"){t.fields??=[];instructionFields(body,t.fields,()=>Math.max(8,...(t.fields??[]).map(f=>f.offset+f.width)),true)}
        if(t.kind==="isa")body.append(label("ISA",select([["",tr("Choisir","Choose")],...draft.architectures.map(a=>[a.id,a.name] as [string,string])],t.architecture??"",v=>set({architecture:v}))))
        const result=el("pre","—","arch-result"),preview=input("",v=>{const r=interpret(draft,t.id,v);result.textContent=[(r.valid?"":"⚠ ")+r.text,...r.details].join("\n")})
        body.append(el("h3",tr("Aperçu","Preview")),label(tr("Binaire","Binary"),preview),result)
    }
    function renderSignals(){
        const body=el("section","","arch-body");content.append(body)
        body.append(el("h3",tr("Liaisons aux signaux réels","Live signal bindings")),el("p",tr("Les chemins désignent des instances, pas des copies de circuit. Les liaisons manquantes sont conservées et signalées.","Paths refer to instances, not circuit copies. Missing bindings are retained and flagged.")))
        const current=listSignals(editor)
        const matching=current.filter(s=>signalLabel(s.ref).toLowerCase().includes(query.toLowerCase()))
        const filter=input(query,v=>{query=v;selectedSignal=""});filter.placeholder=tr("Filtrer par chemin","Filter by path")
        body.append(row(filter,btn(tr("Filtrer / actualiser","Filter / refresh"),render)))
        const options:[string,string][]=[["",tr("Sélectionner un signal","Select a signal")],...matching.slice(0,1000).map(s=>[annotationKey(s.ref),signalLabel(s.ref)] as [string,string])]
        if(matching.length>1000)body.append(el("p",tr("Plus de 1000 résultats : affinez le filtre.","More than 1000 results: refine the filter."),"arch-muted"))
        body.append(select(options,selectedSignal,v=>change(()=>{selectedSignal=v})))
        const s=current.find(s=>annotationKey(s.ref)===selectedSignal)
        if(s){
            const a=draft.annotations.find(a=>annotationKey(a)===selectedSignal)
            const update=(type:string,inline:boolean)=>change(()=>{
                draft.annotations=draft.annotations.filter(a=>annotationKey(a)!==selectedSignal)
                if(type)draft.annotations.push({...s.ref,type,inline})
            })
            body.append(row(label(tr("Interprétation","Interpretation"),select([["",tr("Aucune","None")],...typeOptions()],a?.type??"",v=>update(v,a?.inline??false))),label(tr("Afficher sur la sonde","Display on probe"),check(a?.inline??false,v=>update(a?.type??"binary",v)))))
            if(!(s.component instanceof Probe))body.append(el("small",tr("L’affichage permanent est réservé aux sondes.","Inline display is available on probes only.")))
            body.append(el("pre",signalBits(s)+(a?" · "+interpret(draft,a.type,signalBits(s)).text:""),"arch-result"))
        }
        body.append(el("h3",tr("Annotations enregistrées","Saved annotations")))
        for(const a of draft.annotations){
            const live=resolveSignal(editor,a),r=live?interpret(draft,a.type,signalBits(live)):undefined
            body.append(row(el("span",signalLabel(a)+" · "+a.type+" · "+(live?signalBits(live)+" — "+r!.text:tr("⚠ Référence invalide","⚠ Invalid reference"))),btn(tr("Modifier","Edit"),()=>change(()=>{query="";selectedSignal=annotationKey(a)})),btn("×",()=>change(()=>{draft.annotations=draft.annotations.filter(x=>x!==a)}))))
        }
    }
    function render(){
        const scroll=content.scrollTop
        refreshVisual=()=>{}
        nav.replaceChildren();content.replaceChildren()
        for(const [id,name] of [["isa","ISA"],["types",tr("Types sémantiques","Semantic types")],["signals",tr("Signaux","Signals")]])nav.append(btn(name,()=>change(()=>{tab=id}),tab===id?"active":""))
        if(tab==="isa")renderISA();else if(tab==="types")renderTypes();else renderSignals()
        refreshErrors()
        content.scrollTop=scroll
    }
    render()
}
