/** Least-significant bit first, matching the simulator's node groups. */
export function resizeBus<T>(input: readonly T[], width: number, offset: number, signed: boolean, zero: T): T[] {
    const fill = signed && input.length > offset ? input[input.length - 1] : zero
    return Array.from({ length: width }, (_,i) => offset + i < input.length ? input[offset+i] : fill)
}

/** A reduction gate's operands and the breakout side of adapters are independent pins. */
export function isBusPinGroup(componentType: string, groupName: string, width: number): boolean {
    if (width < 2 || componentType === "gate" || componentType === "gate1") return false
    return !(groupName === "Bits" && (componentType === "bus-merger" || componentType === "bus-splitter"))
}

export type BusPortShape = { width: number, compact: boolean }

/** Expanded pins remain individually connectable; only compact terminals require a full bus. */
export function busConnectionMode(source: BusPortShape | undefined, target: BusPortShape | undefined, singleBit: boolean, direct: boolean, targetFree: boolean): "bus" | "scalar" | "width" | "occupied" {
    const compact = !!(source?.compact || target?.compact)
    if (!direct || (singleBit && !compact)) return compact ? "width" : "scalar"
    if (!source || !target || source.width !== target.width) return compact ? "width" : "scalar"
    if (!targetFree) return compact ? "occupied" : "scalar"
    return "bus"
}

export type BitOrientation = "e" | "s" | "w" | "n"
export type LanePoint = readonly [number, number]

/** Project an unrotated coordinate using the same transform as the canvas. */
export function rotateLanePoint([x,y]: LanePoint, orientation: BitOrientation): LanePoint {
    switch (orientation) {
        case "e": return [x,y]
        case "s": return [-y,x]
        case "w": return [-x,-y]
        case "n": return [y,-x]
    }
}

/** A straight lane group must place bit 0 at the greatest screen coordinate.
 * Only positions are permuted: indices, node IDs, values and wires are untouched.
 */
export function visualLaneIndex(index: number, width: number, first: LanePoint, last: LanePoint, orientation: BitOrientation): number {
    const [dx,dy] = rotateLanePoint([last[0]-first[0],last[1]-first[1]],orientation)
    // Non-linear or coincident groups have no single display axis.
    if ((dx === 0) === (dy === 0)) return index
    return (dx || dy) > 0 ? width-1-index : index
}

/** I/O and probe cells are indexed along the local +Y axis. The mapping is its own inverse. */
export function bitAtLocalCell(slot: number, width: number, orientation: BitOrientation): number {
    return visualLaneIndex(slot,width,[0,0],[0,1],orientation)
}
export function probeDisplayValues<T>(values: readonly T[], orientation: BitOrientation): readonly T[] {
    return Array.from({length:values.length},(_,i)=>values[bitAtLocalCell(i,values.length,orientation)])
}

/** Breakout lanes remain weighted bits, although they are independent connections. */
export function isWeightedLaneGroup(componentType: string, groupName: string, width: number, hasNamedPins: boolean): boolean {
    if (width < 2) return false
    if (groupName === "Bits" && (componentType === "bus-merger" || componentType === "bus-splitter")) return true
    // BCD decoder inputs have named, weighted A/B/C/D bits; segment outputs are independent.
    if (componentType === "dec-7seg" && groupName === "In") return true
    return !hasNamedPins && isBusPinGroup(componentType,groupName,width)
}

/** Parse an MSB-first binary word into the simulator's LSB-first lane order. */
export function parseConstantWord(text: string, width: number, allowSpecial = false): (boolean | "?" | "Z")[] | undefined {
    const word = text.trim().toUpperCase()
    if (!Number.isInteger(width) || width < 1 || word.length !== width || !(allowSpecial ? /^[01?Z]+$/ : /^[01]+$/).test(word)) return undefined
    return Array.from(word).reverse().map(bit => bit === "?" ? "?" : bit === "Z" ? "Z" : bit === "1")
}
