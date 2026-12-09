import test from "node:test"
import assert from "node:assert/strict"
import { makeTruthInputs, circuitSignature, ComponentDocumentation, defaultDocumentation, TestGame, validBinary, summarizeDevelopmentResults } from "../simulator/src/CustomComponentTesting.ts"

test("truth table enumerates grouped inputs in binary order", () => {
    const ports = [{ id: "A", name: "A", bits: 2 }, { id: "B", name: "B", bits: 1 }]
    assert.deepEqual(Array.from({length:8}, (_,i) => makeTruthInputs(ports,i)), [
        ["00","0"],["00","1"],["01","0"],["01","1"],["10","0"],["10","1"],["11","0"],["11","1"],
    ])
})
test("signature ignores input value, reference, wire ordering and propagation delay", () => {
    const noDep = () => undefined
    const a = { components: { A: { type: "in", val: 0, ref: "A" }, G: { type: "gate", orient: "e" } }, wires: [[1,2],[3,4]] }
    const b = { components: { G: { orient: "e", type: "gate" }, A: { type: "in", val: 1 } }, wires: [[3,4,{propagationDelay:0}],[1,2]] }
    assert.equal(circuitSignature(a,noDep),circuitSignature(b,noDep))
    b.wires[0][1] = 5
    assert.notEqual(circuitSignature(a,noDep),circuitSignature(b,noDep))
})
test("a changed dependency invalidates a parent truth table", () => {
    const parent = { components: { X: { type: "custom-child" } } }
    const child = { components: { A: { type: "in", isConstant: true, val: 0 } } }
    const before = circuitSignature(parent, () => child)
    child.components.A.val = 1
    assert.notEqual(before,circuitSignature(parent, () => child))
})
test("documentation codec accepts saved independent test cases", () => {
    const doc = { ...defaultDocumentation(), cases: [{ id: "1", name: "carry", inputs: {A:"1"}, expected: {C:"0"} }] }
    assert.equal(ComponentDocumentation.decode(doc)._tag, "Right")
})

import { readFileSync } from "node:fs"
test("portable overflow example has eight valid independent cases", () => {
    const game = JSON.parse(readFileSync(new URL("../examples/overflow-addition.tests.json",import.meta.url),"utf8"))
    assert.equal(TestGame.decode(game)._tag,"Right")
    assert.equal(game.cases.length,8)
    for (const c of game.cases) {
        const {A,B,R}=c.inputs
        assert.ok([A,B,R,c.expected.V].every(v => validBinary(v,1)))
        assert.equal(c.expected.V, A === B && R !== A ? "1" : "0")
    }
    assert.equal(game.results,undefined)
})

import { resizeBus, isBusPinGroup, busConnectionMode, probeDisplayValues, parseConstantWord } from "../simulator/src/BusBits.ts"
test("bus converter preserves LSB order, slices and extends", () => {
    assert.deepEqual(resizeBus([1,0,1,1],2,0,false,0),[1,0])
    assert.deepEqual(resizeBus([1,0,1,1],2,2,false,0),[1,1])
    assert.deepEqual(resizeBus([1,1],4,0,false,0),[1,1,0,0])
    assert.deepEqual(resizeBus([1,1],4,0,true,0),[1,1,1,1])
    assert.deepEqual(resizeBus([1,0],4,0,true,0),[1,0,0,0])
})

import { ExternalPinLayout } from "../simulator/src/ExternalPinLayout.ts"
test("external pins preserve legacy layouts and optional compact bus presentation", () => {
    const layout = [{id:"A",side:"w",bus:true},{id:"B",side:"w"},{id:"S",side:"e",bus:false}]
    const decoded = ExternalPinLayout.decode(layout)
    assert.equal(decoded._tag,"Right")
    assert.deepEqual(decoded.right,layout)
    assert.equal(ExternalPinLayout.decode([{id:"A",side:"w",bus:"yes"}])._tag,"Left")
})

test("development summary counts only current cases and handles pending, errors and empty suites", () => {
    const cases = ["a","b","c","d","e"].map(id => ({id}))
    const results = { a:{status:"pass"}, b:{status:"pass"}, c:{status:"fail"}, d:{status:"error"}, removed:{status:"fail"} }
    assert.deepEqual(summarizeDevelopmentResults(cases,results),{total:5,pass:2,fail:1,error:1,idle:1})
    delete results.c
    assert.deepEqual(summarizeDevelopmentResults(cases,results),{total:5,pass:2,fail:0,error:1,idle:2})
    assert.deepEqual(summarizeDevelopmentResults([],results),{total:0,pass:0,fail:0,error:0,idle:0})
})

test("changing an output to internal invalidates previously recorded component test results", () => {
    const circuit = { components: { Y: {type:"out",bits:1}, carry: {type:"out",bits:1} }, wires:[[1,2],[3,4]] }
    const before = circuitSignature(circuit,() => undefined)
    circuit.components.carry.isInternal = true
    assert.notEqual(circuitSignature(circuit,() => undefined),before)
})

test("gate operands are scalar pins, never a data bus", () => {
    assert.equal(isBusPinGroup("gate","In",2),false)
    assert.equal(isBusPinGroup("gate","In",8),false)
    assert.equal(isBusPinGroup("gate1","In",1),false)
    assert.equal(isBusPinGroup("bus-splitter","Bits",8),false)
    assert.equal(isBusPinGroup("bus-merger","Bus",8),true)
    assert.equal(isBusPinGroup("in","Out",8),true)
    assert.equal(isBusPinGroup("custom-au","A",8),true)
})
test("expanded groups allow scalar wiring but compact ports enforce bus widths", () => {
    const expanded = {width:8,compact:false}, compact = {width:8,compact:true}, narrow = {width:2,compact:false}
    assert.equal(busConnectionMode(expanded,undefined,false,true,true),"scalar")
    assert.equal(busConnectionMode(expanded,narrow,false,true,true),"scalar")
    assert.equal(busConnectionMode(expanded,expanded,false,true,false),"scalar")
    assert.equal(busConnectionMode(expanded,expanded,false,true,true),"bus")
    assert.equal(busConnectionMode(expanded,expanded,true,true,true),"scalar")
    assert.equal(busConnectionMode(compact,expanded,false,true,true),"bus")
    assert.equal(busConnectionMode(expanded,compact,true,true,true),"bus")
    assert.equal(busConnectionMode(compact,narrow,false,true,true),"width")
    assert.equal(busConnectionMode(compact,undefined,false,true,true),"width")
    assert.equal(busConnectionMode(compact,expanded,false,true,false),"occupied")
})

import { SymbolSize, minimumSymbolSize, snapSymbolSize, fitSymbolCaption } from "../simulator/src/ExternalPinLayout.ts"
test("symbol size snaps to integer grid and respects pin minimum", () => {
    const min=minimumSymbolSize(1,3)
    assert.deepEqual(min,{width:4,height:7})
    assert.deepEqual(snapSymbolSize({width:9.4,height:2},min),{width:9,height:7})
    assert.equal(SymbolSize.decode({width:6.5,height:8})._tag,"Left")
    assert.equal(SymbolSize.decode({width:8,height:8})._tag,"Right")
    assert.equal(fitSymbolCaption("Very long title",12,(s,f)=>s.length*f/2).text,"Ve…")
})

import { SymbolColor, resolveSymbolColor } from "../simulator/src/ExternalPinLayout.ts"
test("symbol color validates and distinguishes inheritance, neutral and explicit override", () => {
    assert.equal(SymbolColor.decode("#FF0088").right,"#ff0088")
    assert.equal(SymbolColor.decode("red")._tag,"Left")
    assert.equal(resolveSymbolColor("#ff0088",undefined),"#ff0088")
    assert.equal(resolveSymbolColor("#ff0088",null),undefined)
    assert.equal(resolveSymbolColor("#ff0088","#123456"),"#123456")
})
test("instance colors do not invalidate functional test results", () => {
    const circuit={components:{A:{type:"custom-adder"}},wires:[]}
    const colored={components:{A:{type:"custom-adder",colorOverride:"#123456"}},wires:[]}
    assert.equal(circuitSignature(circuit,()=>undefined),circuitSignature(colored,()=>undefined))
})

test("probe display keeps MSB at top or left in every orientation", () => {
    const values = [0,1,2,3,4,5,6,7]
    for (const orient of ["e","w","s","n"]) {
        const local = probeDisplayValues(values,orient)
        // For e/w, compare top-to-bottom; for s/n, compare left-to-right.
        const screen = orient === "w" || orient === "s" ? [...local].reverse() : [...local]
        assert.deepEqual(screen,[...values].reverse())
    }
    assert.deepEqual(values,[0,1,2,3,4,5,6,7])
    assert.deepEqual(probeDisplayValues([1],"n"),[1])
})

test("multibit constant values affect functional test signatures, unlike variable inputs", () => {
    const make = (val,isConstant) => ({components:{A:{type:"in",bits:8,val,isConstant}},wires:[]})
    const sig = (val,locked) => circuitSignature(make(val,locked),()=>undefined)
    assert.notEqual(sig("00000101",true),sig("00000110",true))
    assert.equal(sig("00000101",false),sig("00000110",false))
    assert.notEqual(sig("00000101",false),sig("00000101",true))
})

test("constant word editing validates width and preserves bit order", () => {
    assert.deepEqual(parseConstantWord("00000101",8),[true,false,true,false,false,false,false,false])
    assert.deepEqual(parseConstantWord("1",1),[true])
    assert.deepEqual(parseConstantWord(" 00000000 ",8),Array(8).fill(false))
    assert.equal(parseConstantWord("101",8),undefined)
    assert.equal(parseConstantWord("00000002",8),undefined)
    assert.equal(parseConstantWord("0000000Z",8),undefined)
    assert.deepEqual(parseConstantWord("1?0z",4,true),["Z",false,"?",true])
    assert.equal(parseConstantWord("",0),undefined)
})

import { translateWaypoint, circuitBounds, frameCircuit, rectangleResizeEdge, resizeRectangle } from "../simulator/src/CircuitGeometry.ts"
test("clipboard offsets preserve waypoint options and translate all coordinates", () => {
    const points = [[100,200],[120,220,"n"],[140,240,"e","component"],[160,260,"w",null,{lockPos:true}]]
    const translated = points.map(p=>translateWaypoint(p,[-300,500]))
    assert.deepEqual(translated,[[-200,700],[-180,720,"n"],[-160,740,"e","component"],[-140,760,"w",null,{lockPos:true}]])
    assert.deepEqual(points[0],[100,200])
})
test("circuit camera frames off-origin content without moving geometry", () => {
    const points = [{posX:10100,posY:-9100,width:100,height:60},{posX:10900,posY:-9500,width:100,height:60},{posX:12000,posY:-9200,width:0,height:0}]
    const bounds = circuitBounds(points)
    assert.deepEqual(bounds,{left:10050,top:-9530,right:12000,bottom:-9070})
    const view = frameCircuit(bounds,1000,600,100)
    const scale = view.zoom/100
    assert.ok(view.zoom<100)
    assert.ok(Math.abs(((bounds.left+bounds.right)/2+view.x)*scale-500)<1e-8)
    assert.ok(Math.abs(((bounds.top+bounds.bottom)/2+view.y)*scale-300)<1e-8)
    assert.ok((bounds.left+view.x)*scale>=48)
    assert.equal(frameCircuit(bounds,0,600,100),undefined)
    assert.equal(circuitBounds([]),undefined)
    assert.equal(points[0].posX,10100)
})

import { testInputPhases, applyOptionalToJSON } from "../simulator/src/ComponentTestExecution.ts"
test("manual clock sequence prepares data before rising edges and preserves held levels", () => {
    const clocks = [false,false,true]
    assert.deepEqual(testInputPhases(["00","0","0"],["10","1","1"],clocks),[[0,1],[2]])
    assert.deepEqual(testInputPhases(["10","1","1"],["01","0","0"],clocks),[[2],[0,1]])
    assert.deepEqual(testInputPhases(["10","1","1"],["01","1","1"],clocks),[[0]])
    assert.deepEqual(testInputPhases(["10","1","1"],["10","1","1"],clocks),[])
})
test("pretty serialization preserves null and supports objects with toJSON", () => {
    assert.equal(applyOptionalToJSON(null),null)
    assert.equal(applyOptionalToJSON(undefined),undefined)
    assert.equal(applyOptionalToJSON({toJSON:()=>null}),null)
    assert.deepEqual(applyOptionalToJSON({colorOverride:null}),{colorOverride:null})
})

test("group resize hit areas and fixed opposite edges", () => {
    const rect = {posX:100,posY:100,width:80,height:60}
    assert.deepEqual(rectangleResizeEdge(rect,140,100,5),[1,0])
    assert.deepEqual(rectangleResizeEdge(rect,59,69,5),[-1,-1])
    assert.equal(rectangleResizeEdge(rect,100,100,5),undefined)
    assert.equal(rectangleResizeEdge(rect,150,100,5),undefined)
    assert.deepEqual(resizeRectangle(rect,[1,0],27,50,10,20),{posX:115,posY:100,width:110,height:60})
    assert.deepEqual(resizeRectangle(rect,[-1,-1],-20,-10,10,20),{posX:90,posY:95,width:100,height:70})
    assert.deepEqual(resizeRectangle(rect,[1,0],-100,0,10,20),{posX:70,posY:100,width:20,height:60})
    assert.deepEqual(rect,{posX:100,posY:100,width:80,height:60})
})

import { effectiveBitOrder, pinBitAtSlot, pinLaneSpacing } from "../simulator/src/ExternalPinLayout.ts"
test("expanded custom ports always display MSB first, including legacy visual options", () => {
    for (const side of ["w","e","n","s"]) {
        for (const width of [2,8,32]) {
            for (const order of ["lsb-first","msb-first",undefined]) {
                const spacing = pinLaneSpacing(side,2,order)
                const coords = Array.from({length:width},(_,i) => ({bit:i,coord:(side==="w"||side==="e"?1:-1)*spacing*(i-(width-1)/2)}))
                coords.sort((a,b)=>a.coord-b.coord)
                assert.deepEqual(coords.map(v=>v.bit),Array.from({length:width},(_,i)=>pinBitAtSlot(i,width,side,order)))
            }
        }
        assert.equal(pinLaneSpacing(side,0,"msb-first")===0,true)
    }
    assert.equal(effectiveBitOrder("w"),"msb-first")
    assert.equal(effectiveBitOrder("n"),"msb-first")
    assert.equal(ExternalPinLayout.decode([{id:"A",side:"w",bitOrder:"msb-first"}])._tag,"Right")
    assert.equal(ExternalPinLayout.decode([{id:"A",side:"w",bitOrder:"bad"}])._tag,"Left")
})

import { isReversedBusPort, mapBusLanes } from "../simulator/src/ExternalPinLayout.ts"
import { componentTestSignature } from "../simulator/src/CustomComponentTesting.ts"
test("compact bus mapping reverses actual bits only when explicitly selected", () => {
    const bits = [true,false,false,false,false,false,false,false]
    for (const side of ["w","e","n","s"]) {
        const layout = [{id:"A",side,bus:true,busBitOrder:"msb-first"}]
        assert.equal(ExternalPinLayout.decode(layout)._tag,"Right")
        assert.equal(isReversedBusPort(layout,"A"),true)
        assert.deepEqual(mapBusLanes(bits,true),[false,false,false,false,false,false,false,true])
        assert.deepEqual(mapBusLanes(mapBusLanes(bits,true),true),bits)
        assert.deepEqual(mapBusLanes(bits,false),bits)
        assert.equal(isReversedBusPort([{id:"A",side,bus:true,bitOrder:"msb-first"}],"A"),false)
        assert.equal(isReversedBusPort([{...layout[0],bus:false}],"A"),false)
    }
})
test("bus mapping invalidates component test results and nested signatures", () => {
    const circuit={components:{A:{type:"in",bits:8}}}
    const layout=[{id:"A",side:"w",bus:true,busBitOrder:"msb-first"}]
    assert.notEqual(componentTestSignature(circuit,()=>undefined,layout),componentTestSignature(circuit,()=>undefined))
    const parent={components:{child:{type:"custom-child"}}}
    assert.notEqual(componentTestSignature(parent,()=>({circuit,pinLayout:layout})),componentTestSignature(parent,()=>({circuit})))
})

import { binarySignal, formatSignal, appendDebugSample, matchesBreakpoint } from "../simulator/src/DebugSignals.ts"
test("debugger keeps logical bit order and unknown states", () => {
    assert.equal(binarySignal([true,false,true,false]),"0101")
    assert.equal(binarySignal([true,"Z","?"]),"?Z1")
    assert.equal(formatSignal("?Z1","unsigned"),"?Z1")
    assert.equal(formatSignal("11110000","signed"),"-16")
    assert.equal(formatSignal("10000000","unsigned"),"128")
    assert.equal(formatSignal("00001111","hex"),"0x0F")
    assert.equal(formatSignal("1".repeat(64),"unsigned"),"18446744073709551615")
    assert.equal(formatSignal("1".repeat(64),"signed"),"-1")
})
test("debugger traces retain bounded transitions and breakpoints trigger on changes", () => {
    const trace = []
    assert.equal(appendDebugSample(trace,0,"0",2),true)
    assert.equal(appendDebugSample(trace,1,"0",2),false)
    appendDebugSample(trace,2,"1",2)
    appendDebugSample(trace,3,"0",2)
    assert.deepEqual(trace,[{time:2,value:"1"},{time:3,value:"0"}])
    assert.equal(matchesBreakpoint(undefined,"1","1"),false)
    assert.equal(matchesBreakpoint("0","1","1"),true)
    assert.equal(matchesBreakpoint("1","1","1"),false)
})

import { rotateLanePoint, visualLaneIndex, bitAtLocalCell, isWeightedLaneGroup } from "../simulator/src/BusBits.ts"
test("projection keeps lane identity and MSB first on either axis for every rotation", () => {
    for (const width of [2,4,8,16]) {
        for (const orientation of ["e","s","w","n"]) {
            for (const axis of [0,1]) {
                for (const sign of [-1,1]) {
                    const positions = Array.from({length:width},(_,i) => axis === 0 ? [i*sign,7] : [7,i*sign])
                    const projected = positions.map((_,bit) => {
                        const slot = visualLaneIndex(bit,width,positions[0],positions[width-1],orientation)
                        const pos = rotateLanePoint(positions[slot],orientation)
                        return {bit,pos}
                    })
                    const screenAxis = projected[0].pos[0] === projected[width-1].pos[0] ? 1 : 0
                    projected.sort((a,b)=>a.pos[screenAxis]-b.pos[screenAxis])
                    assert.deepEqual(projected.map(p=>p.bit),Array.from({length:width},(_,i)=>width-1-i))
                }
            }
            const values=[1,2,4,32,128,150,105,0,255].map(n=>n%(2**width))
            for(const number of values) {
                const binary=number.toString(2).padStart(width,"0")
                const bits=parseConstantWord(binary,width)
                const local=probeDisplayValues(bits,orientation)
                const screen=orientation==="w"||orientation==="s"?[...local].reverse():local
                assert.equal(screen.map(Number).join(""),binary)
                for(let slot=0;slot<width;slot++) {
                    const bit=bitAtLocalCell(slot,width,orientation)
                    assert.equal(local[slot],bits[bit])
                    assert.equal(bitAtLocalCell(bit,width,orientation),slot)
                }
                assert.equal(binarySignal(bits),binary)
            }
        }
    }
    assert.equal(isWeightedLaneGroup("gate","In",8,false),false)
    assert.equal(isWeightedLaneGroup("display-7seg","In",8,true),false)
    assert.equal(isWeightedLaneGroup("bus-splitter","Bits",8,true),true)
    assert.equal(isWeightedLaneGroup("bus-merger","Bits",8,true),true)
    assert.equal(isWeightedLaneGroup("custom-ram","Addr",8,false),true)
})
test("legacy layout roundtrips without changing functional permutations", () => {
    for (const side of ["e","s","w","n"]) {
        for (const bus of [false,true]) {
            for (const busBitOrder of ["lsb-first","msb-first",undefined]) {
                for(const bitOrder of ["lsb-first","msb-first",undefined]) {
                    const saved=[{id:"A",side,bus,busBitOrder,bitOrder}]
                    const decoded=ExternalPinLayout.decode(JSON.parse(JSON.stringify(saved)))
                    assert.equal(decoded._tag,"Right")
                    const reverse=bus && busBitOrder==="msb-first"
                    assert.equal(isReversedBusPort(decoded.right,"A"),reverse)
                    const changed=[{...decoded.right[0],bus:!bus,reverseBits:reverse}]
                    assert.equal(isReversedBusPort(changed,"A"),reverse)
                    assert.equal(isReversedBusPort([{...changed[0],reverseBits:!reverse}],"A"),!reverse)
                    const circuit={components:{A:{type:"in",bits:8}}}
                    assert.equal(componentTestSignature(circuit,()=>undefined,saved),componentTestSignature(circuit,()=>undefined,changed))
                }
            }
        }
    }
})
