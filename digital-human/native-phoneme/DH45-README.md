# DH-45 — Native CPU Acoustic Phone Baseline

## Purpose
DH-45 is the first AIVAULT-owned audio-to-phone acoustic baseline. It consumes locally decoded PCM and DH-42 Mel/spectral descriptors, trains a deterministic CPU softmax-regression classifier, and evaluates on entire held-out recordings.

## API
- `trainAndEvaluateDH45(manifest, pcmBySampleId, options)`: validates the DH-39 manifest, requires at least two approved recordings, extracts frame features from caller-supplied local PCM, splits by recording, trains only on the training recordings, and reports held-out frame accuracy, coverage, selective accuracy, macro-F1, per-class metrics, and confusion matrix.
- `inferDH45(model, pcm, sampleRate, options)`: emits frame-level phone hypotheses. Frames below the confidence threshold are unresolved.

Each PCM map entry is `{ pcm: Float32Array | Float64Array, sampleRate }`, keyed by the exact DH-39 `sampleId`. PCM sample rate and duration must match the approved manifest metadata, and each entry must carry a `sourceAudioSha256` attestation equal to the manifest audio hash. This is a caller-supplied provenance binding, not an independent hash of decoded PCM bytes; the caller must ensure the PCM was decoded from that exact source file. The audio remains in caller memory; this module does not upload or persist audio.

## Rights gate
Only samples that pass DH-39 validation, have `annotation.status === "approved"`, explicit consent, and a `rights.usageScope` containing `training` are admitted. At least two distinct approved recordings are required so evaluation can hold out a complete recording. No random frame split is used.

## Architecture
- 40 log-Mel bins from DH-42.
- RMS, normalized spectral centroid, spectral flux, voiced flag, normalized F0 and F0 confidence.
- Feature normalization estimated only from training recordings.
- Deterministic online softmax regression; no pretrained weights, CUDA, external model, paid API, or network.
- Confidence threshold supports abstention; scores are not calibrated probabilities.

## Limits
- This is a small linear acoustic baseline, not a neural ASR or production singing recognizer.
- Evaluation is frame-level. Long steady vowels can dominate metrics; review per-class/per-recording performance.
- A held-out recording is not necessarily a held-out speaker unless speaker IDs differ; future corpus design must split by speaker for speaker-independent claims.
- No automatic transcript, lyric-to-audio forced alignment, source separation, or viseme animation.
- Synthetic tests validate code paths only. Real speech and singing accuracy, accompaniment robustness, and iPhone Safari performance remain REQUIRES TEST.

## Test
`node --test digital-human/native-phoneme/dh45-native-acoustic-evaluator.test.mjs`
