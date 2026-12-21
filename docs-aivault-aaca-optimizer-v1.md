# AACA-02 — Conservative Graph Optimization

## Status

Initial dead-code-elimination pass implemented on the existing CPU-first feature branch. Source and tests are committed; execution status must be confirmed separately.

## Implemented pass

`compute-core/optimizer.mjs` validates the input graph, walks backward from declared outputs, retains only the nodes in the dependency closure, removes unused graph inputs, preserves the relative order of retained nodes, and validates the optimized graph again.

The pass does not rewrite arithmetic operations and therefore does not intentionally change floating-point evaluation order.

## Safety constraints

- Input graph must pass AACA IR validation first.
- Only declared outputs and their transitive dependencies are retained.
- Multiple outputs are supported.
- No eval, dynamic code, external calls, or model loading.
- No constant folding in this version because the current IR has no constant-node or immutable-constant representation.
- No operator fusion until fused-kernel numerical semantics and conformance tests exist.
- No claim of speedup until measured benchmarks exist.

## Test command

`node --test tests/compute-core-optimizer.test.mjs`

Tests cover dependency pruning, equivalence of original and optimized graph outputs, multiple outputs, and invalid-IR rejection.

## Next steps

1. Execute IR and optimizer test suites in a supported Node.js environment.
2. Add an explicit constant representation to the IR before implementing constant folding.
3. Add graph-level benchmark cases and verify optimized/unoptimized numerical equivalence.
4. Implement operator fusion only with a matching backend kernel and conformance suite.
