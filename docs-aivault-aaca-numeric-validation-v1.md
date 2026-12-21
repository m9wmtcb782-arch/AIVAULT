# AACA-07 — Numerical Validation and CPU Benchmark

## Numerical validation
- Compare FP32 matrix multiplication against an independent JavaScript Number/FP64 accumulation reference using absolute + relative tolerance.
- Include cancellation-heavy accumulation to expose precision loss.
- Check stable softmax with extreme logits for finite values and row normalization.
- Compare single-thread and Worker Thread FP32 outputs on non-square matrices.
- Verify ReLU and sum against known values.

## Benchmark
Run `node benchmarks/compute-core-matmul.mjs` on a Node.js host.
Sizes: 32, 64, 128, 256 square matrices; 3 repetitions; report median single-thread and worker-thread duration and observed ratio.
Worker count is capped at 8 and availableParallelism(). Results are measurements, not promises of speedup.

## Interpretation limits
- Benchmark results depend on CPU model, Node.js version, thermal/power state, OS scheduling, and memory bandwidth.
- Worker startup and input cloning are included in the worker runtime timing; this implementation creates workers per call and is expected to have overhead on small matrices.
- The FP64 reference is a JavaScript Number accumulation reference, not a formal correctly-rounded BLAS oracle.
- Passing these tests does not establish model inference capability, GPU acceleration, CUDA replacement, or superiority to CUDA.

## Status
Test source committed. Execution status: REQUIRES TEST until run against the exact branch source on a Node.js host.