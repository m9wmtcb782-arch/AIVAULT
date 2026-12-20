# AACA-05 — Data Transfer Manager

## Implemented
- Explicit provider registry and route matching by source, destination and dtype.
- Real CPU host-to-host FP32 copy provider; destination owns a distinct ArrayBuffer.
- Transfer byte limits and metrics (bytes, operation count, elapsed time).
- Provider output validation.

## Not implemented
- CUDA/Metal/ROCm/Vulkan/WebGPU/NPU/FPGA transfer providers.
- Pinned memory, DMA, zero-copy, shared memory, asynchronous queues, stream/event synchronization.
- Automatic device detection or transfer-route fallback.

## Test
Run: `node --test tests/compute-core-transfer.test.mjs`.
Tests cover copy isolation, metrics, route rejection, dtype validation, byte limits, provider output validation and duplicate provider rejection.
Status before execution: REQUIRES TEST.