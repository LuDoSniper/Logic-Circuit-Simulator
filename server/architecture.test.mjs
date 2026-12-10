import test from "node:test"
import assert from "node:assert/strict"
import {readFileSync} from "node:fs"
import {validateArchitecture,validateProject,readProject,emptyArchitectureProject,encode,decode,interpret,annotationKey,numberValue,hexValue} from "../simulator/src/Architecture.ts"
const fixture=id=>JSON.parse(readFileSync(new URL("../examples/isa/"+id+".json",import.meta.url),"utf8")).architecture
const a=fixture("course-cpu"),b=fixture("odd-width")
test("two unrelated declarative ISA definitions validate and encode variable lengths",()=>{
    assert.deepEqual(validateArchitecture(a),[])
    assert.deepEqual(validateArchitecture(b),[])
    assert.equal(encode(a,"add",{dst:"R0",src:"R1"}),"01000001")
    assert.equal(decode(a,"01000001").text,"ADD R0, R1")
    assert.equal(encode(a,"mov",{dst:"R0",src:"R1"}),"00010001")
    assert.equal(encode(a,"ldi",{dst:"R2",src:"R2",imm:"0x96"}),"0001101010010110")
    assert.equal(decode(a,"0001101010010110"+"01000001").bits,16)
    assert.equal(decode(a,"0001101010010110").text,"LDI R2, 150")
    assert.equal(decode(a,"00011010").status,"truncated")
    assert.equal(decode(a,"00010001"+"01000001").bits,8)
    assert.throws(()=>encode(a,"mov",{dst:"R1",src:"R1"}))
    assert.throws(()=>encode(a,"ldi",{dst:"R1",src:"R2",imm:"1"}))
    assert.throws(()=>encode(a,"ldi",{dst:"R1",src:"R1",imm:"256"}))
    assert.equal(encode(b,"small",{delta:"-3",r:"Y"}),"110110110")
    assert.equal(decode(b,"110110110").text,"BUMP Y, -3")
    assert.equal(encode(b,"large",{delta:"7",r:"X",imm:"63"}).length,15)
    assert.equal(decode(b,encode(b,"large",{delta:"7",r:"X",imm:"63"})).text,"LIT X, 63")
    assert.equal(decode(b,"110110111").status,"truncated")
    assert.throws(()=>encode(b,"small",{delta:"8",r:"X"}))
})
test("ambiguous prefixes, explicit priority, field overlaps and malformed input",()=>{
    const copy=structuredClone(a)
    const x=structuredClone(copy.instructions[1])
    x.id="duplicate";x.name="DUP";copy.instructions.push(x)
    assert.match(validateArchitecture(copy).join("\n"),/ambiguous/)
    assert.equal(decode(copy,"00010001").status,"ambiguous")
    x.priority=1
    assert.deepEqual(validateArchitecture(copy),[])
    assert.equal(decode(copy,"00010001").instruction.id,"duplicate")
    const bad=structuredClone(a);bad.instructions[0].fields[1].offset=0
    assert.match(validateArchitecture(bad).join("\n"),/overlapping/)
    const impossible=structuredClone(a);impossible.instructions[1].conditions.push({left:"dst",op:"eq",right:"src"})
    assert.match(validateArchitecture(impossible).join("\n"),/Unsatisfiable/)
    assert.equal(decode(a,"0100?001").status,"indeterminate")
    assert.equal(decode(a,"00000001").status,"unknown")
    assert.equal(decode(a,"0100").status,"truncated")
    assert.ok(validateArchitecture({instructions:[]}).length)
})
test("semantic interpretations are read-only and preserve raw binary ordering",()=>{
    const p={schema:1,architectures:[a,b],types:[
        {id:"fsm",name:"State",description:"Control state",kind:"enum",entries:{"00":"FETCH","01":"DECODE","10":"EXECUTE","11":"WRITEBACK"}},
        {id:"flags",name:"Flags",description:"",kind:"mask",entries:{"001":"Z","010":"N","100":"C"}},
        {id:"instruction",name:"Instruction",description:"",kind:"isa",architecture:a.id},
        {id:"fields",name:"Fields",description:"",kind:"fields",fields:[{name:"state",offset:0,width:2,interpretation:"fsm"},{name:"flags",offset:2,width:3,interpretation:"flags"}]}
    ],annotations:[{path:["CPU","Control"],direction:"out",group:"group:Q",width:2,type:"fsm",inline:true}]}
    const before=JSON.stringify(p)
    assert.deepEqual(validateProject(p),[])
    assert.equal(interpret(p,"fsm","10").text,"EXECUTE")
    assert.equal(interpret(p,"flags","101").text,"Z | C")
    assert.equal(interpret(p,"fields","10101").text,"state=EXECUTE · flags=Z | C")
    assert.equal(interpret(p,"instruction","01000001").text,"ADD R0, R1")
    assert.equal(interpret(p,"signed","11110000").text,"-16")
    assert.equal(interpret(p,"unsigned","11110000").text,"240")
    assert.equal(interpret(p,"ascii","01000001").text,'"A"')
    assert.equal(interpret(p,"boolean","1").text,"true")
    assert.equal(interpret(p,"address","00000100").text,"0x04")
    assert.equal(interpret(p,"fsm","?0").valid,false)
    assert.equal(interpret(p,"fields","10").valid,false)
    assert.equal(numberValue("1".repeat(128)),String((1n<<128n)-1n))
    assert.equal(hexValue("00000001"),"0x01")
    assert.equal(JSON.stringify(p),before)
    assert.deepEqual(readProject(JSON.parse(before)),p)
    assert.deepEqual(readProject(undefined),emptyArchitectureProject())
    assert.equal(annotationKey(p.annotations[0]),annotationKey({...p.annotations[0],type:"binary"}))
    const invalid=structuredClone(p);invalid.types[3].fields[0].interpretation="fields"
    assert.match(validateProject(invalid).join("\n"),/recursive/)
    assert.throws(()=>readProject({...p,schema:2}))
    assert.throws(()=>readProject({...p,annotations:[{...p.annotations[0],type:"missing"}]}))
})
