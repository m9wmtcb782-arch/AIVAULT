# DH-09 — MoveNet CPU runtime candidate

## Scope
- Adds a local browser/WASM CPU inference adapter for the pinned MoveNet SinglePose Lightning ONNX artifact.
- Model URL is pinned to the immutable Hugging Face revision recorded by DH-08.
- Model SHA-256 is verified before session creation.
- User images are decoded locally and are not uploaded.
- The browser adapter letterboxes to 192×192, constructs int32 NHWC RGB input, and expects Float32 output [1,1,17,3].
- Runtime rejects unexpected input/output cardinality and output shape rather than silently guessing.

## Important verification boundary
The upstream MoveNet model card documents int32 RGB [192,192,3] input and Float32 [1,1,17,3] output. The Xenova ONNX binary's actual graph node names, ONNX tensor input layout/type, and export-specific preprocessing have NOT been independently inspected in this environment. The runtime now reads ONNX Runtime Web inputMetadata/outputMetadata and rejects any graph that does not expose exactly one int32 [1,192,192,3] input and one float32 [1,1,17,3] output. This validates graph metadata at runtime, but it does not replace a real model execution test. A real browser model run must confirm it before production use.

## Tests
Node tests use injected runtime doubles. They verify adapter behavior and failure paths only; they do not execute the ONNX binary, validate model accuracy, or measure device latency.

## Constraints
- CPU/WASM only; no CUDA requirement.
- No paid APIs, server inference, Supabase, secrets, role/function changes, or Actions workflow changes.
- Rollback: close this PR or revert its commit; no existing files are modified.
- iPhone Safari and real-image output remain REQUIRES TEST.
