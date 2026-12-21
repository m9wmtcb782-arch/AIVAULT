# DH-48 — AIVAULT-owned CPU phoneme model training core

## Purpose
DH-48 introduces a small, dependency-free JavaScript frame classifier trained on DH-47 compiled log-Mel frames. It is an initial owned baseline, not a claim of production speech recognition.

## Model
- Input: DH-42 log-Mel feature vector (default 40 bins, dimension supplied by DH-47).
- Network: one ReLU hidden layer; separate softmax heads for phone class and Mandarin tone (1–5).
- Optimizer: deterministic online SGD with L2 weight decay.
- Runtime: pure JavaScript CPU; no CUDA, external model weights, network requests, or paid services.
- Inference: frame-level phone/tone prediction only. No sequence decoder or temporal context.

## Data controls
- Accepts only DH-47 compiler outputs with approval/rights declaration gates.
- Requires at least three distinct pseudonymous speakers.
- Splits by speaker into train/validation/test; speakers cannot cross partitions.
- Feature normalization statistics are fitted on training frames only.
- Phone inventory and feature dimensions must match across all samples.
- Reports phone accuracy, macro-F1, confusion matrix, tone accuracy, and joint cross-entropy.
- Checkpoint SHA-256 covers the canonical JSON payload; it detects accidental changes, not malicious replacement or provenance truth.

## Important limitations
- The DH-47 rights/consent fields are declarations; this code cannot independently establish legal rights or consent.
- No real corpus is included or used by this PR. Synthetic fixtures are only for software smoke tests.
- A model trained on synthetic fixtures is not a meaningful speech model and its metrics must not be presented as product accuracy.
- This is a frame-wise MLP baseline, not a production recognizer, G2P, ASR, singing recognizer, forced aligner, or lip-sync system.
- No deployment, upload, backend, Supabase, agent-role, or GitHub Actions changes are included.
- Actual training requires a reviewed, consented, balanced corpus and independent train/validation/test evaluation on real recordings.

## API
- `splitBySpeaker(compiledSamples, options)`
- `trainCpuPhonemeModel(compiledSamples, options)`
- `predictPhonemeFrame(features, model)`
- `createDh48Checkpoint(trainingResult)` (Web Crypto SHA-256)
- `verifyDh48Checkpoint(checkpoint)` (detects payload tampering)

## Validation
Tests use synthetic compiled-sample fixtures. They do not establish recognition accuracy. Browser/iPhone execution and real-corpus evaluation remain REQUIRES TEST.
