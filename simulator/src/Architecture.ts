// Pure metadata and bit-string transforms. Never imports or writes simulator state.
export type Field = { name: string, offset: number, width: number, fixed?: string, signed?: boolean, register?: boolean, reserved?: boolean, description?: string }
export type Condition = { left: string, op: "eq" | "ne", right: string, literal?: boolean }
export type Instruction = { id: string, name: string, bits: number, syntax: string, description: string, priority: number, fields: Field[], conditions: Condition[] }
export type Architecture = { id: string, name: string, description: string, version: string, wordBits: number, addressUnitBits: number, registers: Record<string,string>, flags: Record<string,string>, instructions: Instruction[] }
export type SemanticType = { id: string, name: string, description: string, kind: "enum" | "fields" | "mask" | "isa", entries?: Record<string,string>, entryDescriptions?: Record<string,string>, fields?: (Field & { interpretation?: string })[], architecture?: string }
export type SignalAnnotation = { path: string[], direction: "in" | "out", group: string, width: number, type: string, inline: boolean }
export type ArchitectureProject = { schema: 1, architectures: Architecture[], types: SemanticType[], annotations: SignalAnnotation[] }
export const emptyArchitectureProject = (): ArchitectureProject => ({schema:1,architectures:[],types:[],annotations:[]})
export const builtins = ["binary","hex","unsigned","signed","ascii","boolean","address"] as const
const binary = (s: unknown): s is string => typeof s === "string" && /^[01]+$/.test(s)
const integer = (n: unknown, min: number, max: number): n is number => typeof n === "number" && Number.isInteger(n) && n >= min && n <= max
const obj = (x: unknown): x is Record<string,unknown> => typeof x === "object" && x !== null && !Array.isArray(x)
const str = (x: unknown): x is string => typeof x === "string" && x.length <= 2048
const ident = (x: unknown): x is string => typeof x === "string" && /^[A-Za-z0-9_][A-Za-z0-9_.-]{0,127}$/.test(x)
const wordWidth = 256
const own = (o: object,k: string) => Object.prototype.hasOwnProperty.call(o,k)
function dict(x: unknown, test: (k:string,v:unknown)=>boolean): x is Record<string,string> {
    return obj(x) && Object.keys(x).length <= 512 && Object.entries(x).every(([k,v])=>test(k,v))
}
function fieldShape(x: unknown): x is Field {
    return obj(x) && ident(x.name) && integer(x.offset,0,wordWidth-1) && integer(x.width,1,wordWidth) &&
        (x.fixed===undefined||binary(x.fixed)) && (x.signed===undefined||typeof x.signed==="boolean") &&
        (x.register===undefined||typeof x.register==="boolean") && (x.reserved===undefined||typeof x.reserved==="boolean") &&
        (x.description===undefined||str(x.description))
}
function conditionShape(x: unknown): x is Condition {
    return obj(x)&&ident(x.left)&&(x.op==="eq"||x.op==="ne")&&str(x.right)&&(x.literal===undefined||typeof x.literal==="boolean")
}
function instructionShape(x: unknown): x is Instruction {
    return obj(x)&&ident(x.id)&&str(x.name)&&integer(x.bits,1,wordWidth)&&str(x.syntax)&&str(x.description)&&integer(x.priority,-100000,100000)&&
        Array.isArray(x.fields)&&x.fields.length<=wordWidth&&x.fields.every(fieldShape)&&Array.isArray(x.conditions)&&x.conditions.length<=256&&x.conditions.every(conditionShape)
}
export function architectureShape(x: unknown): x is Architecture {
    return obj(x)&&ident(x.id)&&str(x.name)&&str(x.description)&&str(x.version)&&integer(x.wordBits,1,wordWidth)&&integer(x.addressUnitBits,1,wordWidth)&&
        dict(x.registers,(k,v)=>binary(k)&&k.length<=wordWidth&&str(v)&&v.length>0)&&dict(x.flags,(k,v)=>ident(k)&&str(v))&&
        Array.isArray(x.instructions)&&x.instructions.length<=128&&x.instructions.every(instructionShape)
}
function typeShape(x: unknown): x is SemanticType {
    return obj(x)&&ident(x.id)&&str(x.name)&&str(x.description)&&["enum","fields","mask","isa"].includes(String(x.kind))&&
        (x.entries===undefined||dict(x.entries,(k,v)=>binary(k)&&k.length<=wordWidth&&str(v)))&&
        (x.entryDescriptions===undefined||dict(x.entryDescriptions,(k,v)=>binary(k)&&k.length<=wordWidth&&str(v)))&&
        (x.fields===undefined||(Array.isArray(x.fields)&&x.fields.length<=wordWidth&&x.fields.every(f=>fieldShape(f)&&((f as Field & {interpretation?:unknown}).interpretation===undefined||ident((f as Field & {interpretation?:unknown}).interpretation)))))&&
        (x.architecture===undefined||ident(x.architecture))
}
function annotationShape(x: unknown): x is SignalAnnotation {
    return obj(x)&&Array.isArray(x.path)&&x.path.length>0&&x.path.length<=64&&x.path.every(p=>str(p)&&p.length>0)&&
        (x.direction==="in"||x.direction==="out")&&str(x.group)&&integer(x.width,1,wordWidth)&&ident(x.type)&&typeof x.inline==="boolean"
}
export const annotationKey = (a: Pick<SignalAnnotation,"path"|"direction"|"group">) => JSON.stringify([a.path,a.direction,a.group])
function unique(ids: string[]) { return new Set(ids).size===ids.length }
function fieldErrors(fields: Field[], width: number) {
    const errors: string[] = [], slots=new Set<number>()
    if (!unique(fields.map(f=>f.name))) errors.push("Duplicate field name")
    for (const f of fields) {
        if(f.offset+f.width>width) errors.push(f.name+": outside instruction")
        if(f.fixed!==undefined&&f.fixed.length!==f.width) errors.push(f.name+": fixed width mismatch")
        if(f.reserved&&f.fixed===undefined) errors.push(f.name+": reserved field requires fixed bits")
        for(let i=f.offset;i<f.offset+f.width;i++) {if(slots.has(i)) errors.push(f.name+": overlapping bit "+i);slots.add(i)}
    }
    return errors
}
function conditionsErrors(i: Instruction) {
    const errors:string[]=[]
    for(const c of i.conditions){
        const left=i.fields.find(f=>f.name===c.left),right=i.fields.find(f=>f.name===c.right)
        if(!left|| (c.literal? !binary(c.right)||c.right.length!==left.width : !right||right.width!==left.width)) errors.push("Invalid condition: "+c.left+" "+c.op+" "+c.right)
    }
    return errors
}
// Equality constraints are union-find; inequality clauses require at least one differing bit.
// A bounded exact search detects overlaps even for variable-length prefix rules.
function compatible(a: Instruction,b?: Instruction): boolean | undefined {
    const width=Math.max(a.bits,b?.bits??0), zero=width,one=width+1
    const parent=Array.from({length:width+2},(_,i)=>i)
    const find=(i:number):number=>parent[i]===i?i:(parent[i]=find(parent[i]))
    const union=(i:number,j:number)=>{parent[find(i)]=find(j)}
    const clauses:[number,number][][]=[]
    for(const ins of b?[a,b]:[a]){
        for(const f of ins.fields) if(f.fixed!==undefined) for(let j=0;j<f.width;j++) union(f.offset+j,f.fixed[j]==="1"?one:zero)
        for(const c of ins.conditions){
            const l=ins.fields.find(f=>f.name===c.left)!,r=ins.fields.find(f=>f.name===c.right)
            const pairs=Array.from({length:l.width},(_,j):[number,number]=>[l.offset+j,c.literal?(c.right[j]==="1"?one:zero):r!.offset+j])
            if(c.op==="eq") pairs.forEach(([x,y])=>union(x,y))
            else clauses.push(pairs)
        }
    }
    if(find(zero)===find(one))return false
    const fixed=new Map([[find(zero),0],[find(one),1]])
    const normalized=clauses.map(cl=>cl.map(([x,y]):[number,number]=>[find(x),find(y)]).filter(([x,y])=>x!==y))
    let budget=20000
    function search():boolean|undefined{
        if(--budget<0)return undefined
        let variable:number|undefined
        for(const cl of normalized){
            let satisfied=false,unknown:number|undefined
            for(const [x,y] of cl){
                const vx=fixed.get(x),vy=fixed.get(y)
                if(vx!==undefined&&vy!==undefined){if(vx!==vy){satisfied=true;break}}
                else unknown=vx===undefined?x:y
            }
            if(satisfied)continue
            if(unknown===undefined)return false
            variable=unknown
        }
        if(variable===undefined)return true
        for(const v of [0,1]){
            fixed.set(variable,v);const result=search();fixed.delete(variable)
            if(result!==false)return result
        }
        return false
    }
    return search()
}
export function validateArchitecture(a: unknown): string[] {
    if(!architectureShape(a))return ["Invalid architecture schema"]
    const errors:string[]=[]
    if(!a.name.trim()||!a.version.trim())errors.push("Name and version required")
    if(!unique(a.instructions.map(i=>i.id)))errors.push("Duplicate instruction ID")
    if(!unique(Object.values(a.registers)))errors.push("Duplicate register name")
    for(const i of a.instructions){
        const local=[...fieldErrors(i.fields,i.bits),...conditionsErrors(i)]
        if(!i.name.trim()||!i.syntax.trim())local.push("Name and syntax required")
        const covered=i.fields.reduce((n,f)=>n+f.width,0)
        if(covered!==i.bits)local.push("Every bit must be defined (including reserved bits)")
        for(const f of i.fields)if(f.register&&!Object.keys(a.registers).some(k=>k.length===f.width))local.push(f.name+": no register encodings of matching width")
        for(const m of i.syntax.matchAll(/\{([^{}]+)\}/g))if(!i.fields.some(f=>f.name===m[1]))local.push("Unknown syntax field "+m[1])
        if(!local.length&&compatible(i)!==true)local.push("Unsatisfiable or too complex decoding rule")
        errors.push(...local.map(e=>i.name+": "+e))
    }
    if(errors.length)return errors
    for(let i=0;i<a.instructions.length;i++)for(let j=i+1;j<a.instructions.length;j++){
        const x=a.instructions[i],y=a.instructions[j]
        if(x.priority!==y.priority)continue
        const result=compatible(x,y)
        if(result!==false)errors.push(x.name+" / "+y.name+(result===undefined?": overlap check too complex; set explicit priorities":": ambiguous decoding; use disjoint conditions or different priorities"))
    }
    return errors
}
export function validateProject(x: unknown): string[] {
    if(!obj(x)||x.schema!==1||!Array.isArray(x.architectures)||x.architectures.length>32||!Array.isArray(x.types)||x.types.length>128||!Array.isArray(x.annotations)||x.annotations.length>4096)return ["Invalid workbench schema (expected version 1)"]
    if(!x.architectures.every(architectureShape)||!x.types.every(typeShape)||!x.annotations.every(annotationShape))return ["Invalid architecture, semantic type or signal annotation"]
    const p=x as ArchitectureProject, errors=p.architectures.flatMap(a=>validateArchitecture(a).map(e=>a.name+": "+e))
    if(!unique(p.architectures.map(a=>a.id))||!unique([...builtins,...p.types.map(t=>t.id)])||!unique(p.annotations.map(annotationKey)))errors.push("Duplicate identifier")
    const known=new Set<string>([...builtins,...p.types.map(t=>t.id)])
    for(const t of p.types){
        if(!t.name.trim())errors.push(t.id+": name required")
        if((t.kind==="enum"||t.kind==="mask")&&!t.entries)errors.push(t.id+": mappings required")
        if(t.kind==="fields"&&!t.fields)errors.push(t.id+": fields required")
        if(t.kind==="isa"&&!p.architectures.some(a=>a.id===t.architecture))errors.push(t.id+": missing architecture")
        if(t.fields)for(const e of fieldErrors(t.fields,wordWidth))errors.push(t.id+": "+e)
        for(const f of t.fields??[])if(f.interpretation&&!known.has(f.interpretation))errors.push(t.id+": unknown field type "+f.interpretation)
    }
    const visit=(id:string,seen:Set<string>):boolean=>{
        if(seen.has(id))return false
        const next=new Set([...seen,id])
        return (p.types.find(t=>t.id===id)?.fields??[]).every(f=>!f.interpretation||visit(f.interpretation,next))
    }
    for(const t of p.types)if(!visit(t.id,new Set()))errors.push(t.id+": recursive semantic type")
    for(const a of p.annotations)if(!known.has(a.type))errors.push("Missing annotation type "+a.type)
    return errors
}
export function readProject(x: unknown): ArchitectureProject {
    if(x===undefined)return emptyArchitectureProject()
    const errors=validateProject(x)
    if(errors.length)throw Error(errors.slice(0,20).join("\n"))
    return structuredClone(x as ArchitectureProject)
}
export function fieldBits(word:string,f:Field){return word.slice(f.offset,f.offset+f.width)}
export function numberValue(bits:string,signed=false):string {
    if(!binary(bits))return "?"
    const n=BigInt("0b"+bits)
    return String(signed&&bits[0]==="1"?n-(1n<<BigInt(bits.length)):n)
}
export function hexValue(bits:string){return binary(bits)?"0x"+BigInt("0b"+bits).toString(16).toUpperCase().padStart(Math.ceil(bits.length/4),"0"):"?"}
function fieldText(a:Architecture,f:Field,v:string){return f.register?(own(a.registers,v)?a.registers[v]:"? register "+v):numberValue(v,!!f.signed)}
function match(i:Instruction,word:string): boolean | undefined {
    // Evaluate all known constraints, including prefixes of constants.
    for(const f of i.fields)if(f.fixed!==undefined){
        const part=fieldBits(word,f)
        for(let j=0;j<part.length;j++)if(part[j]!=="?"&&part[j]!=="Z"&&part[j]!==f.fixed[j])return false
    }
    let unknown=word.length<i.bits||!binary(word.slice(0,i.bits))
    for(const c of i.conditions){
        const l=i.fields.find(f=>f.name===c.left)!,r=i.fields.find(f=>f.name===c.right)
        const x=fieldBits(word,l),y=c.literal?c.right:fieldBits(word,r!)
        let different=false,complete=x.length===l.width&&y.length===l.width
        for(let j=0;j<Math.min(x.length,y.length);j++){
            if(!binary(x[j])||!binary(y[j]))complete=false
            else if(x[j]!==y[j])different=true
        }
        if(c.op==="eq"&&different||c.op==="ne"&&complete&&!different)return false
        if(!different&&!complete)unknown=true
    }
    return unknown?undefined:true
}
export type Decoded = { status:"ok"|"unknown"|"ambiguous"|"truncated"|"indeterminate", text:string, bits:number, instruction?:Instruction, fields?:Record<string,string>, details:string[] }
export function decode(a:Architecture,word:string):Decoded {
    const fallback=(status:Decoded["status"],text:string):Decoded=>({status,text,bits:0,details:[]})
    if(!/^[01?Z]+$/.test(word))return fallback("unknown","Invalid binary word")
    const candidates=a.instructions.map(i=>({i,m:match(i,word)})).filter(x=>x.m!==false).sort((a,b)=>b.i.priority-a.i.priority)
    if(!candidates.length)return fallback("unknown","Unknown instruction")
    const top=candidates.filter(x=>x.i.priority===candidates[0].i.priority)
    const complete=top.filter(x=>x.m===true)
    if(complete.length>1)return fallback("ambiguous","Ambiguous instruction: "+complete.map(x=>x.i.name).join(", "))
    if(top.some(x=>x.m===undefined))return word.includes("?")||word.includes("Z")?fallback("indeterminate","Unknown signal bits"):fallback("truncated","Incomplete instruction")
    const i=complete[0].i,fields=Object.fromEntries(i.fields.map(f=>[f.name,fieldBits(word,f)]))
    if(i.fields.some(f=>f.register&&!own(a.registers,fields[f.name])))return fallback("unknown","Unknown register encoding")
    const text=i.syntax.replace(/\{([^{}]+)\}/g,(_,name:string)=>fieldText(a,i.fields.find(f=>f.name===name)!,fields[name]))
    return {status:"ok",text,bits:i.bits,instruction:i,fields,details:[...i.fields.map(f=>f.name+": "+fields[f.name]+" — "+fieldText(a,f,fields[f.name])+(f.description?" · "+f.description:"")),i.description].filter(Boolean)}
}
function encodeValue(a:Architecture,f:Field,raw:string):string {
    if(f.register){const entry=Object.entries(a.registers).find(([k,v])=>k.length===f.width&&v===raw);if(entry)return entry[0]}
    if(/^0[bB][01]+$/.test(raw)&&raw.length===f.width+2)return raw.slice(2)
    if(!/^(?:-?[0-9]+|0[xX][0-9a-fA-F]+|0[bB][01]+)$/.test(raw))throw Error(f.name+": invalid number/register")
    const n=BigInt(raw),limit=1n<<BigInt(f.width),min=f.signed?-(limit>>1n):0n,max=f.signed?(limit>>1n)-1n:limit-1n
    if(n<min||n>max)throw Error(f.name+": out of range")
    return (n<0?n+limit:n).toString(2).padStart(f.width,"0")
}
export function encode(a:Architecture,id:string,values:Record<string,string>):string {
    const i=a.instructions.find(x=>x.id===id)
    if(!i)throw Error("Unknown instruction ID")
    const bits=Array<string>(i.bits).fill("0")
    for(const f of i.fields){
        const v=f.fixed??encodeValue(a,f,own(values,f.name)?values[f.name]:"")
        for(let j=0;j<f.width;j++)bits[f.offset+j]=v[j]
    }
    const word=bits.join(""),result=decode(a,word)
    if(result.status!=="ok"||result.instruction?.id!==id)throw Error("Encoded fields do not select "+i.name+": "+result.text)
    return word
}
export type Interpretation = { text:string, details:string[], valid:boolean }
export function interpret(p:ArchitectureProject,type:string,bits:string,depth=0):Interpretation {
    const make=(text:string,details:string[]=[],valid=true)=>({text,details,valid})
    if(depth>32)return make("Recursive type",[],false)
    if(type==="binary")return make(bits,[],binary(bits))
    if(!binary(bits))return make("Unknown / high impedance",[],false)
    if(type==="hex"||type==="address")return make(hexValue(bits))
    if(type==="unsigned"||type==="signed")return make(numberValue(bits,type==="signed"))
    if(type==="boolean")return bits.length===1?make(bits==="1"?"true":"false"):make("Boolean requires 1 bit",[],false)
    if(type==="ascii")return bits.length===8&&Number("0b"+bits)<128?make(JSON.stringify(String.fromCharCode(Number("0b"+bits)))):make("ASCII requires an 8-bit ASCII code",[],false)
    const t=p.types.find(t=>t.id===type)
    if(!t)return make("Missing semantic type",[],false)
    if(t.kind==="enum")return own(t.entries??{},bits)?make(t.entries![bits],[t.entryDescriptions?.[bits]??"",t.description].filter(Boolean)):make("Unknown enumeration value",[],false)
    if(t.kind==="mask"){
        const entries=Object.entries(t.entries??{}).filter(([k])=>k.length===bits.length).sort(([a],[b])=>a.localeCompare(b))
        if(!entries.length)return make("Mask width mismatch",[],false)
        const n=BigInt("0b"+bits),matched=entries.filter(([k])=>(n&BigInt("0b"+k))===BigInt("0b"+k))
        return make(matched.map(([,v])=>v).join(" | ")||"—",[...matched.map(([k,v])=>t.entryDescriptions?.[k]?v+": "+t.entryDescriptions[k]:""),t.description].filter(Boolean))
    }
    if(t.kind==="isa"){
        const a=p.architectures.find(a=>a.id===t.architecture)
        if(!a)return make("Missing ISA",[],false)
        const result=decode(a,bits)
        return make(result.text,result.details,result.status==="ok")
    }
    const fields=t.fields??[]
    if(fields.some(f=>f.offset+f.width>bits.length))return make("Field outside signal width",[],false)
    const vals=fields.map(f=>({f,v:interpret(p,f.interpretation??(f.signed?"signed":"unsigned"),fieldBits(bits,f),depth+1)}))
    return make(vals.map(({f,v})=>f.name+"="+v.text).join(" · "),vals.flatMap(({f,v})=>[f.name+": "+fieldBits(bits,f)+" — "+v.text,...v.details.map(d=>"  "+d)]),vals.every(x=>x.v.valid))
}
