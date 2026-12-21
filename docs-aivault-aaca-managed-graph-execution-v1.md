# AACA-08 — Managed Graph Execution

## Scope
This stage connects CPU Runtime-produced tensors to the bounded TensorMemoryManager and executes AACA IR one node at a time.

## Implemented contract
- createCpuRuntime({ memoryManager }) allocates each produced Tensor through a memory lease.
- Managed Tensor objects borrow the lease Float32Array instead of allocating a second backing array.
- createManagedGraphExecutor validates IR and inputs, checks the planner intermediate peak against the manager live budget, executes nodes in topological order, and releases managed intermediates at last use.
- Graph outputs remain leased until the caller invokes releaseOutputs().
- Caller-owned input tensors are never released by the executor, even if they were allocated by the same manager; only tensors created by the current graph run can be released by releaseOutputs().
- On execution failure, intermediate leases created during that run are released.

## Boundaries
- CPU host memory only; not GPU VRAM/NPU memory.
- Planner estimate covers graph node outputs, not caller-owned inputs or unrelated host allocations.
- The allocator enforces its actual configured byte cap. The planner estimate is an additional preflight.
- Legacy runGraph() remains unchanged and does not automatically release intermediates; use the managed graph executor for this lifecycle.
- Worker-thread execution is not integrated with this memory manager.

## Verification
Test file: tests/compute-core-managed-graph-executor.test.mjs
Status: REQUIRES TEST until executed against exact branch source.
