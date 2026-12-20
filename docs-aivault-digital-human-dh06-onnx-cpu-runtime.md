# DH-06 — Browser-local ONNX Runtime Web CPU inference

## Runtime design
- Uses ONNX Runtime Web's WASM execution provider explicitly: `executionProviders: ['wasm']`.
- Downloads only the pinned public model artifact from Hugging Face; user photos are not sent to that host.
- Verifies the ONNX artifact SHA-256 against the reviewed model checksum before session creation.
- Uses browser-native image decoding and Canvas preprocessing to create RGB float32 [1,256,256,3] input.
- Runs the model in the browser, checks the [1,256,256,6] logits output, and passes it to the DH-05 adapter.
- Hashes the actual source image bytes with Web Crypto SHA-256 and returns no upload/persistence operation.
- Closes ImageBitmap resources in a finally block.

## Dependencies and boundaries
- The caller must supply a compatible ONNX Runtime Web `ort` object; this module does not bundle or dynamically download the runtime JavaScript/WASM files.
- The ONNX model is 16.5 MB and is downloaded from the pinned public repository on request; model caching is not implemented here.
- CPU WASM is the only configured provider. No CUDA, GPU, server inference, paid API, or hosted inference is used.
- Cancellation is checked before/after major steps; an in-flight ONNX session.run call is not forcibly interrupted by AbortSignal.
- This is a real inference execution path when connected to the actual model bytes and genuine ONNX Runtime Web. Unit tests use mocked runtime/session output and do not prove model accuracy or actual browser compatibility.

## Verification
- Tests verify SHA-256 helper behavior, pinned model download/checksum control flow, CPU provider selection, input/output tensor shapes, local pixel preprocessing, output adaptation, and resource cleanup.
- Actual ONNX model loading, real WASM inference, iPhone Safari compatibility, and performance remain REQUIRES TEST.
