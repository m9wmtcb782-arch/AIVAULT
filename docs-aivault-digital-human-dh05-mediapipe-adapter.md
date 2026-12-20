# DH-05 — MediaPipe multiclass human parsing adapter

## Model selection
Selected an initial CPU-friendly baseline candidate: Google's MediaPipe `selfie_multiclass_256x256`, using the ONNX conversion published at `senty-au/selfie_multiclass_256x256-ONNX`.

- Declared license: Apache-2.0; the model card states the original Google weights are unchanged.
- Input: float32 RGB tensor [1, 256, 256, 3], normalized to [0, 1].
- Output: float32 logits [1, 256, 256, 6]; apply softmax to obtain probabilities.
- Classes: background, hair, body skin, face skin, clothes, others/accessories.
- Published ONNX artifact SHA-256: `35ec1ecd9ee7f85073c99c00020b7f6751b69506eeacf683bc8665f6117f85b0`.

## Implemented in this stage
- Adds an adapter for an ONNX runtime's real Float32 logits tensor.
- Checks tensor type/shape, finite values, source dimensions, source-image SHA-256, and the pinned model artifact checksum metadata.
- Applies stable per-pixel softmax, selects classes, carries max-class confidence, and nearest-neighbor expands the low-resolution map to source dimensions.
- Maps the model's generic clothes class to `clothing_unclassified`; it is deliberately NOT mislabeled as upper/lower clothing.
- Maps body skin and face skin to the broad skin class.

## Important limitations
- This adapter does not execute ONNX inference, download weights, or bundle ONNX Runtime. A separate local CPU runtime must load and hash-check the exact model file and pass its actual output tensor.
- The model is only 256x256 and intended for selfie/near-camera framing. Hair edges and small details are limited; this is not suitable as final geometry or rigging truth.
- It has no left/right arm, hand, leg, foot, or detailed garment labels. It is a coarse foreground/appearance parsing stage, not full anatomical parsing.
- The checksum argument is metadata supplied by the caller. The model-loading layer must independently hash the actual artifact bytes before inference; this adapter cannot prove that by itself.
- No model weights are committed to AIVAULT; no paid APIs or hosted inference are used.

## Verification
Test file: `tests/digital-human-mediapipe-multiclass-adapter.test.mjs`.
The tests exercise tensor adaptation, class mapping, confidence, checksum and bounds validation with constructed logits. They do NOT run the actual ONNX model or verify segmentation quality on photographs.
