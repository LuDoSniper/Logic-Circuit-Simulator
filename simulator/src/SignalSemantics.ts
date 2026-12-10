import { annotationKey, interpret, hexValue, numberValue, type ArchitectureProject, type SignalAnnotation } from "./Architecture"
import { isWeightedLaneGroup } from "./BusBits"
import { CustomComponent } from "./components/CustomComponent"
import { ComponentBase, type Component } from "./components/Component"
import { NodeBase, type Node } from "./components/Node"
import { Wire } from "./components/Wire"
import type { Drawable, DrawableParent } from "./components/Drawable"
import { binaryStringRepr } from "./utils"

export type SignalRef = Pick<SignalAnnotation,"path"|"direction"|"group"|"width">
export type LiveSignal = { ref:SignalRef, component:Component, nodes:readonly Node[] }
export function signalPath(c:Component): string[] | undefined {
    const path:string[]=[]
    let comp=c
    for(;;){
        if(!comp.ref)return undefined
        path.unshift(comp.ref)
        if(comp.parent.isMainEditor())return path
        if(!(comp.parent instanceof CustomComponent))return undefined
        comp=comp.parent
    }
}
export function componentSignals(c:Component): LiveSignal[] {
    const path=signalPath(c)
    if(!path)return []
    const result:LiveSignal[]=[]
    for(const [direction,nodes] of [["in",c.inputs._all],["out",c.outputs._all]] as const){
        const used=new Set<Node>()
        for(const n of nodes){
            if(used.has(n))continue
            const g=n.group
            const weighted=g!==undefined&&isWeightedLaneGroup(c.def.type,g.name,g.nodes.length,g.hasNameOverrides)
            const members:readonly Node[]=weighted?g!.nodes:[n]
            members.forEach(m=>used.add(m))
            result.push({ref:{path,direction,group:weighted?"group:"+g!.name:"pin:"+n.idName,width:members.length},component:c,nodes:members})
        }
    }
    return result
}
export function resolveSignal(root:DrawableParent,ref:SignalRef):LiveSignal|undefined{
    let parent=root
    for(let i=0;i<ref.path.length;i++){
        const c=parent.components.get(ref.path[i])
        if(!c)return undefined
        if(i===ref.path.length-1)return componentSignals(c).find(s=>annotationKey(s.ref)===annotationKey(ref)&&s.ref.width===ref.width)
        if(!(c instanceof CustomComponent))return undefined
        parent=c
    }
    return undefined
}
export function listSignals(root:DrawableParent,limit=5000):LiveSignal[]{
    const result:LiveSignal[]=[]
    function walk(p:DrawableParent,depth:number){
        if(depth>32||result.length>=limit)return
        for(const c of p.components.all()){
            result.push(...componentSignals(c))
            if(c instanceof CustomComponent)walk(c,depth+1)
            if(result.length>=limit)return
        }
    }
    walk(root,0)
    return result.slice(0,limit)
}
export function signalLabel(s:SignalRef){return s.path.join(" / ")+" · "+s.direction.toUpperCase()+" "+s.group.replace(/^(group|pin):/,"")+" ["+s.width+"]"}
export function signalBits(s:LiveSignal){return binaryStringRepr(s.nodes.map(n=>n.value))}
export function findAnnotation(p:ArchitectureProject,s:LiveSignal){
    return p.annotations.find(a=>a.width===s.ref.width&&annotationKey(a)===annotationKey(s.ref))
}
export function signalInterpretation(p:ArchitectureProject,s:LiveSignal){
    const a=findAnnotation(p,s)
    return a?interpret(p,a.type,signalBits(s)):undefined
}
export function drawableSignals(d:Drawable):LiveSignal[]{
    if(d instanceof Wire){
        const all=[...componentSignals(d.startNode.component),...componentSignals(d.endNode.component)]
        return all.filter(s=>s.nodes.some(n=>n===d.startNode||n===d.endNode))
    }
    if(d instanceof NodeBase)return componentSignals(d.component).filter(s=>s.nodes.some(n=>n===d))
    if(d instanceof ComponentBase)return componentSignals(d as Component)
    return []
}
export function semanticTooltipText(d:Drawable,p:ArchitectureProject):string{
    if(!p.annotations.length)return ""
    return drawableSignals(d).flatMap(s=>{
        const a=findAnnotation(p,s)
        if(!a)return []
        const bits=signalBits(s),v=interpret(p,a.type,bits)
        return [signalLabel(s.ref),bits+" · "+hexValue(bits)+" · "+numberValue(bits), (v.valid?"":"⚠ ")+v.text,...v.details]
    }).join("\n")
}
export function inlineSignalText(c:Component,p:ArchitectureProject):string|undefined{
    if(!p.annotations.length)return undefined
    for(const s of componentSignals(c)){
        const a=findAnnotation(p,s)
        if(a?.inline){const result=interpret(p,a.type,signalBits(s));return (result.valid?"":"⚠ ")+result.text}
    }
    return undefined
}
