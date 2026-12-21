# AACA-06 — Unified Compute Orchestrator

## Pipeline
1. Validate the versioned AACA graph IR.
2. Produce an intermediate-tensor memory lifetime estimate.
3. Reject graphs whose estimated peak exceeds the configured policy.
4. Copy each FP32 input through the registered host-to-host transfer provider.
5. Recreate owned input tensors in the supplied CPU runtime.
6. Dispatch to a registered backend satisfying all required operators.
7. Return execution output and per-stage orchestration/transfer metrics.

## Important boundaries
- The memory planner is advisory. The peak policy checks an estimate; it does not intercept or cap allocations inside the runtime.
- The included transfer provider performs host-to-host copies only.
- The included executable backend remains the CPU runtime.
- No GPU/NPU/FPGA, asynchronous scheduling, graph fusion, model loading, or hardware discovery is implemented.
- No production deployment or main-branch merge is part of this change.

## Tests
Run: `node --test tests/compute-core-orchestrator.test.mjs`.
Tests cover end-to-end CPU execution, pipeline reporting, memory estimate policy rejection before transfers, input shape validation, unsupported operator rejection, and dependency validation.
Status until executed: REQUIRES TEST.