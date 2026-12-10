# Architecture workbench (0.7.0)

Open **ISA** in the toolbar in an editable project. The modal has three tabs:
* **ISA** — manage architectures, registers and flags; create/duplicate/delete instructions, position fields visually, set fixed or reserved bits, add equality/inequality constraints, encode operands and decode a binary prefix.
* **Semantic types** — built-in binary, hexadecimal, unsigned/signed two's complement, ASCII, boolean, address; custom enums (FSM/control states), fields with nested interpretation, masks and ISA types.
* **Signals** — select a hierarchical instance and logical group or scalar pin, bind an interpretation, optionally show it permanently on a probe. Filter by path and refresh live values. Unresolved paths/widths are flagged. The raw signal stays available. Hover a component, wire or node to see the interpretation; the existing live debugger shows it beside the numeric value.

Apply the draft to the project in one undo snapshot. Cancel discards the draft. The workbench import replaces only metadata after confirmation; independent ISA import adds a definition, regenerating a colliding architecture ID. Export a definition or the whole workbench. Reference definitions are in [examples/isa](../examples/isa): `course-cpu.json` and `odd-width.json`. These are examples, not CPU behavior embedded in Logica. The course ISA has provisional reserved-bit and operand conventions for instructions not yet fully specified.

## Declarative schema

The project field `architectureProject` is optional and contains `{schema:1, architectures:[], types:[], annotations:[]}`. Old circuits have an empty workbench; existing circuit format and node IDs are unchanged. Invalid metadata imports are rejected before replacing the circuit. Independent ISA files use `{schema:1, architecture:{...}}`. Metadata is included in project saves, JSON exports and undo history. Library-only exports do not include it; use the independent ISA/workbench export.

Architecture fields:
* `wordBits`, `addressUnitBits`: positive 1–256 bit sizes; metadata only, not a simulator CPU constraint.
* `registers`: binary encoding to name, `flags`: ID to description.
* `instructions`: unique IDs, names, lengths in bits (1–256), descriptions, integer priorities, syntax templates and fields.
* A field has `name`, `offset` (0 = first/MSB bit of instruction stream), `width`, optional `fixed` binary bits, `reserved` (must have a fixed value), `signed`, `register`, and `description`. Fields cover the entire instruction and cannot overlap.
* Conditions are ANDed; `{left:"dst",op:"eq"|"ne",right:"src"}` compares same-width fields. With `literal:true`, right is a binary word. Subopcodes and masks are represented by fixed fields; split discontiguous masks into fixed field ranges. Higher priority wins. Equal-priority overlapping rules (including variable-length prefixes) are rejected. The bounded constraint solver may reject extremely complex overlap checks and request explicit priorities.
* Syntax uses literal text and `{field}` placeholders. This is a safe formatting template, not executable JS. The encoder currently accepts explicit field operands (including both sides of an equality); numbers are decimal, 0x hex or 0b binary, register names map to declared encodings. Exact-width 0b words may represent raw signed bit patterns.

Decode operates on the first instruction of a binary stream; it returns status, consumed bits, fields and display text. A higher-priority unresolved longer instruction is reported as truncated/indeterminate instead of prematurely decoding a shorter one. No immediate word is interpreted as another instruction when decoding the first complete instruction. Unknown register encodings are reported. This is not yet a full text assembler or streaming disassembler.

Semantic types: enum maps exact binary values, mask lists matching named masks, fields slice MSB-relative ranges and may reference other semantic types, isa references an architecture ID. Cycles are rejected. Raw unknown/high-impedance states remain visible and are flagged. Annotation keys contain instance ref path, direction and stable logical group/pin name, plus expected width. Distinct instances have distinct paths; renaming/deleting an instance or changing its port may invalidate a reference. Reusing the exact same path/name/width is not a globally unique object identity; annotations are project-specific. On a wire, the annotation belongs to the source/destination signal, not to an independently simulated wire. Inline labels are supported on probes only. The signal picker bounds enumeration to 5000 signals, and displays up to 1000 filtered results; deeply nested very large circuits may need additional navigation in a future release.

## Separation and future phases

`Architecture.ts` has no imports from the simulator. The same pure decode/encode and interpretation code is shared by the UI and tests. `SignalSemantics.ts` resolves actual logical lanes from the existing hierarchy and reads their values only. Neither module executes instructions or maintains state on behalf of the circuit.

Phase 2 should introduce a memory-provider contract with stable hierarchical cell references, explicit read/write capabilities, validated batch writes and undo integration. Constants in custom ROMs can be a provider; RAM inspection or state override must be explicit and separate from electrically clocked writes. A future assembler can use the current encoder/decoder and syntax templates, adding lexical parsing, symbols, address-unit alignment, labels, source map and bounded memory loading. No memory copy is currently created.

Phase 3 should extend existing live debugger controls with persisted roles and event/condition bindings for actual clock, retirement, current instruction address (distinct from PC), and memory access. Step-instruction must wait for a configured real retirement event, never infer it from PC increments. No extra simulation engine is necessary.

## Validation

`npm run compile`, `npm run bundle`, `npm run test:server`, `npm run test:component`. The latter includes pure architecture tests and Chrome production-bundle integration for the existing circuits plus metadata creation, UI display, persistence and electrical non-interference.
