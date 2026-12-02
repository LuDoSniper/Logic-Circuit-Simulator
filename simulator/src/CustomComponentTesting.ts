import * as t from "io-ts"
import type { ExternalPinLayout } from "./ExternalPinLayout"

const Port = t.type({ id: t.string, name: t.string, bits: t.number })
const Truth = t.type({ signature: t.string, inputs: t.array(Port), outputs: t.array(Port), rows: t.array(t.array(t.string)) })
const Case = t.type({ id: t.string, name: t.string, inputs: t.record(t.string, t.string), expected: t.record(t.string, t.string) })
export const ComponentTesting = t.type({
    description: t.string, showDescription: t.boolean, showTruth: t.boolean,
    cases: t.array(Case), 
})
export const DevelopmentResult = t.intersection([t.type({ status: t.keyof({ pass: null, fail: null, error: null }) }), t.partial({ actual: t.record(t.string, t.string), message: t.string })])
export type DevelopmentResult = t.TypeOf<typeof DevelopmentResult>

export function summarizeDevelopmentResults(cases: readonly { id: string }[], results: Readonly<Record<string, DevelopmentResult>>) {
    const counts = { total: cases.length, pass: 0, fail: 0, error: 0, idle: 0 }
    for (const test of cases) {
        const result = Object.prototype.hasOwnProperty.call(results, test.id) ? results[test.id] : undefined
        counts[result?.status ?? "idle"]++
    }
    return counts
}
const ResultSet = t.type({ signature: t.string, cases: t.record(t.string, DevelopmentResult) })
export const ComponentDocumentation = t.intersection([ComponentTesting, t.partial({ truth: Truth, results: ResultSet })])
// Exchange keys are independent of the internal IDs in the receiving circuit.
export const TestGame = t.intersection([t.type({
    format: t.literal("logic-remaster-tests"), version: t.literal(1),
    inputs: t.array(Port), outputs: t.array(Port), cases: t.array(Case),
}), t.partial({ component: t.string, results: t.unknown })])
export type TestGame = t.TypeOf<typeof TestGame>
export function validBinary(value: unknown, bits: number): value is string {
    return typeof value === "string" && value.length === bits && /^[01]+$/.test(value)
}
export type ComponentDocumentation = t.TypeOf<typeof ComponentDocumentation>
export type TruthTable = t.TypeOf<typeof Truth>
export type DevelopmentCase = t.TypeOf<typeof Case>
export type TestPort = t.TypeOf<typeof Port>
export function defaultDocumentation(): ComponentDocumentation {
    return { description: "", showDescription: true, showTruth: true, cases: [] }
}

// Stable signature of the tested circuit, independent of record order and current input switches.
// Include nested definitions so updating a dependency invalidates the published truth table.
type CircuitShape = { components?: Record<string, Record<string, unknown>>, wires?: readonly unknown[] }
function canonical(value: unknown): string {
    if (Array.isArray(value)) return "[" + value.map(canonical).join(",") + "]"
    if (value !== null && typeof value === "object") {
        const record = value as Record<string, unknown>
        return "{" + Object.keys(record).filter(k => record[k] !== undefined).sort().map(k => JSON.stringify(k) + ":" + canonical(record[k])).join(",") + "}"
    }
    return JSON.stringify(value) ?? "null"
}
export function circuitSignature(circuit: CircuitShape, dependency: (id: string) => CircuitShape | undefined, seen = new Set<string>(), layout?: ExternalPinLayout, dependencyLayout?: (id: string) => ExternalPinLayout | undefined): string {
    const components = Object.fromEntries(Object.entries(circuit.components ?? {}).map(([id, repr]) => {
        const copy = { ...repr }
        delete copy.ref
        if (typeof copy.type === "string" && copy.type.startsWith("custom-")) delete copy.colorOverride
        if (copy.type === "in" && copy.isConstant !== true) delete copy.val
        return [id, copy]
    }))
    const wires = (circuit.wires ?? []).map(wire => {
        if (!Array.isArray(wire)) return canonical(wire)
        const opts = wire[2]
        if (typeof opts !== "object" || opts === null) return canonical(wire)
        const copy = { ...opts } as Record<string, unknown>
        delete copy.propagationDelay
        return canonical(Object.keys(copy).filter(k => copy[k] !== undefined).length ? [wire[0],wire[1],copy] : [wire[0],wire[1]])
    }).sort()
    const dependencies: Record<string, string> = {}
    for (const repr of Object.values(components)) {
        if (typeof repr.type !== "string" || !repr.type.startsWith("custom-")) continue
        const id = repr.type.slice(7)
        if (seen.has(id) || Object.prototype.hasOwnProperty.call(dependencies,id)) continue
        const def = dependency(id)
        if (def !== undefined) dependencies[id] = circuitSignature(def, dependency, new Set([...seen,id]),dependencyLayout?.(id),dependencyLayout)
    }
    const reversedBusPorts = Object.keys(components).filter(id => {
        const pin = layout?.find(entry => entry.id === id)
        return pin?.bus === true && pin.busBitOrder === "msb-first"
    }).sort()
    return canonical({ components, wires, dependencies, ...(reversedBusPorts.length ? {reversedBusPorts} : {}) })
}
export function componentTestSignature(circuit: CircuitShape, dependency: (id: string) => {circuit:CircuitShape,pinLayout?:ExternalPinLayout} | undefined, layout?: ExternalPinLayout): string {
    return circuitSignature(circuit,id=>dependency(id)?.circuit,new Set<string>(),layout,id=>dependency(id)?.pinLayout)
}
export function makeTruthInputs(ports: readonly TestPort[], row: number): string[] {
    let remaining = ports.reduce((sum, p) => sum + p.bits, 0)
    return ports.map(port => {
        remaining -= port.bits
        return Math.floor(row / 2 ** remaining).toString(2).slice(-port.bits).padStart(port.bits, "0")
    })
}
