# DH-45 — AIVAULT Native Acoustic Core

## Purpose
DH-45 is the first AIVAULT-owned CPU acoustic baseline. It maps DH-42 feature frames to the reviewed phone labels in DH-39 annotations.

## Pipeline
1. DH-39 validates source metadata, rights, consent, and reviewed time intervals.
2. DH-42 (or a compatible feature extractor) supplies timestamped numeric feature frames.
3. DH-45 binds each feature set to the exact source audio SHA-256, labels frames whose timestamps fall inside reviewed annotation intervals, and trains a standardized multiclass logistic-regression classifier.
4. Inference returns a phone only when score and top-two margin pass caller thresholds; otherwise it returns `low_confidence`.

## Input contract
`featureSets` is an array of objects:
- `sampleId`: exact DH-39 sample ID
- `audioSha256`: exact source audio SHA-256
- `frames`: `[{ timeMs, features: number[] }]`
All frames in a training run must share one finite feature dimension. Frames outside reviewed annotation intervals are ignored. Frames must not exceed source duration.

## Important limits
- This is a frame-level linear baseline, not a neural network, CTC model, forced aligner, or singing-specific recognizer.
- The model does not extract acoustic features from PCM itself; it consumes DH-42-compatible feature vectors.
- Confidence scores are uncalibrated.
- Frame-level random train/test splits leak recording and speaker information. Evaluation must hold out whole recordings and preferably speakers.
- Synthetic fixtures verify code paths only. No real recording has been used to train or validate this model.
- Singing performance, accompaniment robustness, melisma, vibrato, and iPhone Safari remain NOT VERIFIED.
- The corpus manifest remains empty unless users add genuinely rights-cleared and reviewed samples.

## Example
`trainDH45FromManifest(manifest, featureSets, { epochs: 80 })`

## Verification
`node --test digital-human/native-phoneme/dh45-native-acoustic-model.test.mjs`
