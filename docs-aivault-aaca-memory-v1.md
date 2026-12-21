# AACA-04 — Tensor Memory Manager and Graph Memory Planner

## Implemented
- Bounded FP32 ArrayBuffer allocator with explicit leases.
- Exact-size buffer reuse; reused buffers are zero-filled.
- Active/cached/allocated/free byte accounting.
- Idempotent release and idle-cache clearing.
- Configurable total allocation and cache budgets.
- IR-based intermediate tensor lifetime plan with last-use release points and estimated peak live bytes.

## Boundaries
- The allocator is a CPU-side JavaScript ArrayBuffer manager; it is not GPU VRAM, NPU unified memory, pinned memory, or zero-copy DMA.
- Graph planner is an estimate only. It does not change runtime execution, allocate graph tensors, or prove the runtime's actual peak memory.
- Inputs are externally owned; graph outputs are retained through graph completion.
- No memory compaction, asynchronous transfer, shared-memory worker pool, or device allocator is implemented.

## Tests
Run: `node --test tests/compute-core-memory.test.mjs`
Coverage: budget enforcement, exact-size reuse, zeroing, release idempotence, cache clearing, invalid sizes, graph last-use planning, output retention, invalid IR.
Status until executed in a Node.js environment: REQUIRES TEST.

## Next
Integrate planner reports with graph execution, add allocator conformance tests, then implement explicit host/device transfer contracts for optional hardware backends.