# DH-23 — CPU Log-Mel Frontend and Phoneme Model Adapter

## Purpose
Create a local CPU audio-feature frontend and a strict adapter contract for an independently supplied phoneme classifier. This is a model integration foundation, not a trained speech-recognition model.

## Pipeline
1. DH-22 decodes a user-selected audio file into normalized mono PCM.
2. DH-23 computes windowed FFT power and log-mel filterbank features on CPU.
3. A caller-supplied model receives the feature matrix and returns framewise logits.
4. DH-23 applies softmax/argmax, confidence thresholding and merges contiguous frame labels into timestamped segments.
5. The segments can be normalized into DH-20 phoneme symbols after the model's label inventory is explicitly mapped.

## API
```js
import { extractLogMelFeatures, classifyLogMelFrames } from './digital-human/logmel-phoneme-runtime.mjs';

const features = extractLogMelFeatures({ pcm, sampleRate: 16000 });
const result = await classifyLogMelFrames(features, modelAdapter, {
  labels: ['sil', 'a', 'i', 'u', '...'],
  confidenceThreshold: 0.45
});
```

The supplied `modelAdapter.infer(features, shape)` must return a Float32Array of exactly `frameCount * labels.length` logits, in frame-major order. Label order must exactly match the model output class order.

## CPU and input limits
- PCM sample rate: 8–48 kHz; max 4,800,000 samples.
- Frame: 128–2048 samples; hop: 40–frameSize.
- FFT: power of two, frameSize–4096.
- Mel bins: 20–80.
- Max frames: 30,000.
- Max estimated mel accumulation operations: 40 million.
- No GPU/CUDA requirement.

## Files
- `digital-human/logmel-phoneme-runtime.mjs`
- `tests/digital-human-logmel-phoneme-runtime.test.mjs`

## Verification boundary
Synthetic tests are authored for dimensions/timestamps, silence, input limits, model adapter output, segment merging and invalid logits. They are NOT EXECUTED. Actual model inference is NOT VERIFIED because no trained weights are bundled or supplied. Browser/iPhone execution and speech/music recognition quality remain REQUIRES TEST.

## Explicit limitations
- No model weights, training corpus, language model or downloadable model artifact is bundled.
- No claim of actual Mandarin/English recognition quality.
- Framewise argmax is not forced alignment; phoneme boundaries are approximate frame boundaries.
- The caller must provide a model whose training labels and order are known.
- DH-20 still requires phoneme labels in its supported inventory; a separate explicit label adapter is required for model-specific labels.
- Singing voice and polyphonic music require a model trained for those conditions; speech-trained weights are not sufficient.
- No audio upload, persistence, microphone capture, source separation, speaker identity or face deformation.

## Rollback
Close PR #180 or revert its commits. No main branch, Supabase, secrets, agent roles, GitHub Actions workflows or existing UI are modified.
