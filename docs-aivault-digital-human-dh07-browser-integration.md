# DH-07 — Browser integration for local CPU segmentation

## Added
- `digital-human/onnxruntime-web-loader.mjs`: loads the fixed ONNX Runtime Web 1.31.1 ESM build from jsDelivr and points WASM assets at the same pinned release directory. Forces single-thread WASM CPU mode to avoid cross-origin-isolation requirements on ordinary static hosting.
- `digital-human/segmentation-lab.html`: standalone browser UI to choose a local photo, load the model, run local CPU inference, and visualize the semantic mask overlay.
- The UI uses a 4-million-pixel output-mask ceiling to reduce memory pressure on phones. Original photo SHA-256 is retained; output mask dimensions may be lower than the source dimensions.
- No photo upload, cloud inference, database write, account permission, or paid API is used.

## External artifacts
- ONNX Runtime Web 1.31.1 MIT, pinned by version.
- MediaPipe selfie multiclass ONNX Apache-2.0, pinned by SHA-256 in DH-05/DH-06.
- Runtime JavaScript/WASM and model weights are fetched from public CDN/repository endpoints at first run. They are not committed into this repository. This requires internet access and trusts the pinned upstream distribution endpoints.

## Known model limitations
- 256×256 six-class selfie parsing only: background, hair, body skin, face skin, clothes, accessories.
- Clothes are intentionally mapped to a generic clothing class; no separate upper/lower garment or anatomical limb segmentation.
- Not a 3D reconstruction, mesh, rig, or identity model.
- Real ONNX inference, model quality, iOS Safari behavior, and device memory/performance still require a real browser/device test.

## Verification
- Unit tests cover loader configuration and existing runtime orchestration with test doubles.
- A passing unit test does not establish that the remote WASM assets or actual ONNX model run successfully on a user's device.
