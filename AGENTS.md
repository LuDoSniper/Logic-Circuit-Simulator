# Logica — contributor instructions

## Release and deployment (permanent owner preference)

For every deployed application version, update the visible in-app version and changelog in the same source commit. For Logica, prepend a unique, incremented version to releases.json, with French and English release notes and the actual date. The production bundler derives the displayed version and commit from this file and the checked-out revision. Do not manually override this metadata or claim a deployment that has not been verified. This preference applies to the owner's other applications as well: if a visible version/changelog is absent, establish a maintainable one before releasing.

Before production, require successful compile, production bundle, server tests, component tests and applicable regression tests. Deploy the validated main commit using the existing private deployment request mechanism; verify the private workflow and, when reachable, the served build-info.json matches the commit and version. Do not deploy a failed build or bypass verification. Keep existing application data and configuration intact.

## Logical bit identity and presentation

Internal lanes are LSB-first. A weighted multibit group's screen order is MSB at top/left and LSB at bottom/right in all four orientations. Never reorder node arrays or serialized node IDs merely to change layout. Do not treat named independent signals (e.g. seven-segment outputs or reduction-gate operands) as weighted bus lanes. A splitter/merger's individually connectable bits still have weights.

A purely visual change (orientation, pin side, compact or expanded terminals) must never alter functional lane mapping. Preserve legacy bitOrder metadata, but normalize presentation to the universal convention. Legacy compact busBitOrder=msb-first remains a logical reversal; reverseBits explicitly controls the mapping independently of display. Apply the same mapping in live simulation, test sandboxes, and functional signatures.

Keep old exports loadable, preserve intentional permutations and restore connections by logical lane when recreating instances. Add asymmetric-value, orientation, connection, persistence and nested-component regressions for every change in this area.

## Programmable architecture workbench

Architecture metadata is optional, project-local and versioned independently. Do not hardcode a user's CPU or execute instructions in software on behalf of the circuit. Keep encoding/decoding and semantics pure, declarative, validated and shared. Bind observers to actual hierarchical instances and logical lane identities; missing references must be reported, not silently guessed. Never rewrite a circuit or memory because a definition changed. Add tests for two unrelated ISAs, variable lengths, comparisons, ambiguity, import/export and unchanged circuit outputs before releasing. Memory providers and instruction-step boundaries in future phases must use explicit real-circuit bindings.

For workbench output regressions, test the actual production bundle in Chrome with light and dark themes, real mouse/keyboard interactions, visible text rectangles, clipping/hit testing and foreground/background contrast (at least 4.5:1 for normal text). DOM text alone is not a visibility test. Keep encode/decode result DOM stable and reveal the output after an action.
