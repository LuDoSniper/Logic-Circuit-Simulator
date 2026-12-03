export type DebugFormat = "bin" | "hex" | "unsigned" | "signed"
export type DebugBit = boolean | "?" | "Z"
export type DebugSample = { time: number, value: string }
export function binarySignal(bits: readonly DebugBit[]): string {
    return [...bits].reverse().map(v => v === true ? "1" : v === false ? "0" : v).join("")
}
export function formatSignal(binary: string, format: DebugFormat): string {
    if (format === "bin" || !/^[01]+$/.test(binary)) return binary
    if (format === "hex") {
        const padded = binary.padStart(Math.ceil(binary.length / 4) * 4, "0")
        return "0x" + (padded.match(/.{4}/g) ?? []).map(n => parseInt(n, 2).toString(16).toUpperCase()).join("")
    }
    const negative = format === "signed" && binary[0] === "1"
    const digits = [0]
    for (const bit of binary) {
        let carry = (bit === "1") !== negative ? 1 : 0
        for (let i = 0; i < digits.length; i++) {
            const n = digits[i] * 2 + carry
            digits[i] = n % 10
            carry = Math.floor(n / 10)
        }
        if (carry) digits.push(carry)
    }
    if (negative) {
        let i = 0
        while (i < digits.length && digits[i] === 9) { digits[i] = 0; i++ }
        if (i === digits.length) digits.push(1)
        else digits[i]++
    }
    return (negative ? "-" : "") + digits.reverse().join("")
}
export function appendDebugSample(trace: DebugSample[], time: number, value: string, limit = 256): boolean {
    if (trace.length && trace[trace.length - 1].value === value) return false
    trace.push({time, value})
    if (trace.length > limit) trace.splice(0, trace.length - limit)
    return true
}
export function matchesBreakpoint(previous: string | undefined, current: string, target: string): boolean {
    return previous !== undefined && previous !== current && current === target
}
