# AIVAULT Autonomous Compute Architecture (AACA)

## AACA-01 — Versioned Graph IR

**Status:** Initial CPU-first IR validator and lowering adapter committed to the existing compute-core feature branch. Runtime execution still uses the existing CPU runtime. This is not yet a compiler, machine-code generator, GPU backend, or model format.

### Design goals

- Keep model/graph descriptions independent of CPU, CUDA, Metal, ROCm, WebGPU, or future hardware.
- Make graph data declarative and JSON-compatible; never evaluate user-supplied code.
- Version the IR explicitly so future schema changes can be negotiated.
- Validate shapes, dtypes, operator arity, dependencies, and resource limits before execution.
- Keep model weights and tensor payloads outside the graph document.
- Lower only through an explicitly supplied runtime.

### v1 graph structure

```json
{
  "ir_version": "aaca.ir.v1",
  "graph_id": "two-layer-basic",
  "inputs": [
    { "name": "left", "dtype": "float32", "shape": [2, 2] },
    { "name": "right", "dtype": "float32", "shape": [2, 2] }
  ],
  "nodes": [
    { "id": "product", "op": "matmul", "inputs": ["left", "right"] },
    { "id": "activated", "op": "relu", "inputs": ["product"] }
  ],
  "outputs": ["activated"]
}
```

### v1 operator allowlist

| Operator | Input arity | Shape rule |
|---|---:|---|
| matmul | 2 | `[M,K] × [K,N] → [M,N]` |
| add | 2 | Inputs must have identical shapes |
| relu | 1 | Shape unchanged |
| softmax | 1 | Shape unchanged; last axis in CPU runtime |
| sum | 1 | Output shape `[1]` |

All v1 inputs use FP32. Broadcasting, dynamic shapes, control flow, loops, custom operators, gradients, quantized types, sparse tensors, and automatic differentiation are not supported.

### Implementation

- `compute-core/ir.mjs`: schema validation, static shape inference, immutable normalized graph, and explicit adapter to `runtime.runGraph`.
- `tests/compute-core-ir.test.mjs`: version, shape inference, execution, operator allowlist, dependency order, exact input matching, and resource-limit tests.

### Security and resource boundaries

- Unknown fields and operators are rejected.
- Node references must point to graph inputs or earlier nodes.
- Graph inputs declare metadata only; tensor values are passed separately by the caller.
- Default limits: 256 nodes and 1,000,000 elements per tensor descriptor.
- The IR validator does not load files, fetch URLs, execute code, or access secrets.
- Runtime-level allocation limits remain independently enforced by the CPU runtime.

### Roadmap

1. AACA-01: versioned declarative IR and static shape inference — initial implementation.
2. AACA-02: optimizer passes (constant folding, dead-node elimination, safe operator fusion).
3. AACA-03: backend interface and CPU lowering.
4. AACA-04: benchmark harness and numerical conformance tests.
5. AACA-05: memory planner and reusable execution buffers.
6. AACA-06: hardware-specific code generation and pluggable device backends.

### Verification

Test command: `node --test tests/compute-core-ir.test.mjs`.

**Current verification state:** source files committed/read-back can be confirmed from GitHub. Test execution must be reported separately; do not infer a passing result from the presence of test files.

### Rollback

Revert the AACA-01 commit(s) on the feature branch, or remove the three AACA-01 files and restore this document to its prior version. No main-branch merge, deployment, Supabase changes, workflow changes, external API, paid service, or model download is part of this work.
