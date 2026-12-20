# DH-24 — Verified ONNX Phoneme Model CPU Runtime

## Purpose
DH-24 connects the DH-23 log-mel frontend to an explicitly supplied ONNX phoneme classifier, using ONNX Runtime Web WASM CPU. It verifies model bytes against a caller-provided SHA-256 before creating the inference session.

## Model contract
A model manifest must explicitly declare:
- model ID and version
- task: Mandarin phoneme, English phoneme, singing phoneme, or custom
- HTTPS artifact URL and SHA-256
- maximum artifact size (up to 80 MB)
- ONNX input/output node names
- log-mel bin count
- ordered output label inventory

Expected ONNX input tensor: float32 `[1, frames, nMels]`.
Expected ONNX output tensor: float32 logits `[1, frames, labels]`.
The labels order must exactly match the model's output class order.

## API
```js
const model = await createPhonemeOnnxCpuAdapter({ manifest });
const features = extractLogMelFeatures({ pcm, sampleRate: 16000 });
const recognized = await model.recognize(features);
await model.release();
```

The module uses the existing pinned ONNX Runtime Web CPU/WASM loader. No CUDA or paid service is required.

## Files
- `digital-human/phoneme-onnx-cpu-runtime.mjs`
- `tests/digital-human-phoneme-onnx-cpu-runtime.test.mjs`

## Critical status
No actual trained Mandarin/English/singing model artifact has been selected or included in this PR. Therefore this is an executable ONNX runtime adapter contract, NOT a completed phoneme recognizer. No model URL, SHA-256, label inventory or accuracy claim is fabricated.
Synthetic tests are authored but NOT EXECUTED. Real model graph compatibility, real inference, recognition quality, browser and iPhone Safari remain REQUIRES TEST.

## Privacy and cost
Audio remains in local memory. The model download is an explicitly declared public HTTPS artifact and may contact that artifact host; no audio is uploaded. Model hosting availability, bandwidth and license must be reviewed before selecting a real artifact. No paid API or CUDA dependency.

## Rollback
Close PR #181 or revert its commits. No main branch content, Supabase, secrets, agent roles, GitHub Actions workflows or existing UI should be modified.
