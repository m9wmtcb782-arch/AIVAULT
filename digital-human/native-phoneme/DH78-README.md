# DH-78 — AIVAULT-owned CPU CTC sequence trainer

## Feature contract
Training input is the DH-49/DH-42/DH-45 CPU feature vector, exactly 46 dimensions:
- 40 triangular Mel bins using Hann-windowed STFT and log1p compression
- log RMS, Nyquist-normalized spectral centroid, spectral flux, voiced flag, normalized F0, F0 confidence
- fixed 16 kHz, 25 ms frame, 10 ms hop, 512-point FFT, 65–800 Hz F0 band, 40–8000 Hz Mel range
- feature vector version DH49_FEATURE_VECTOR_V1

Every recording must declare the identical full feature contract. At least three distinct speakers are required; splits are speaker-disjoint and deterministic. Normalization is fitted on training speakers only.

## Model
A blank-inclusive one-hidden-layer CPU MLP trained with DH-77 CTC loss and logits gradients. Requires human-reviewed phone sequences; it does not automatically transcribe lyrics.

## Limits
No real singing corpus has been trained or evaluated. Synthetic fixtures test code paths only and do not establish singing recognition accuracy. Consent and annotation flags are declarations and require independent review. No network, paid APIs, or uploaded audio.


## API
- `trainDh78CtcModel(samples, options)` trains an in-memory blank-inclusive CPU MLP from human-reviewed phoneme sequences.
- `predictDh78CtcFrames(features, model)` returns frame logits and class probabilities.


## Speaker-diversity training gate
Before normalization or model-weight initialization, the trainer audits the deterministic speaker split. The default experimental minimum is **2 distinct speakers per partition and 2 recordings per speaker in train, validation, and test**. Under the current 70% / 15% / 15% split rule, this requires at least 14 distinct speakers and 28 recordings; passing is only a minimum readiness guardrail, not proof of statistical sufficiency.

If the policy is not met, the trainer returns `status: "BLOCKED"` and does not initialize or train model weights. Tests using tiny synthetic fixtures must explicitly pass a weaker `readinessPolicy`; such results remain smoke tests and must not be reported as real-corpus training.

## Evaluation reporting and duplicate control
- Training input rejects repeated source-audio SHA-256 values, including duplicates assigned to the same speaker under different sample IDs.
- Train, validation, and test reports include aggregate greedy Phone Error Rate (PER) and a separate PER / CTC-loss summary for each singer in that partition.
- Per-singer metrics are diagnostic evidence only. They are not independent proof of generalization until the test corpus is real, sufficiently large, and held out before model selection.

## Optimizer stability controls
- Each recording's CTC loss and logits gradient use target-phone-length mean reduction, reducing the direct preference for longer annotated sequences during per-recording SGD updates.
- Global L2 gradient norm clipping is applied before the parameter update; default threshold is 5 and can be configured with `gradientClipNorm` (0, 100].
- Per-epoch evidence records the maximum pre-clip gradient norm and number of clipped recording updates.
- These controls improve numerical stability but do not replace a temporal acoustic architecture, minibatch training, validation-based checkpoint selection, or real-singing evaluation.

## Validation-selected checkpoint
- DH-78 now evaluates validation mean CTC loss after each epoch, retains the lowest-loss parameter snapshot, and restores that snapshot before reporting final train/validation/test metrics.
- Early stopping defaults to patience 5 and minimum improvement 0.0001; both are configurable. The result records selected epoch, best validation loss, epochs completed, and whether early stopping fired.
- The held-out test split is not used for epoch selection. This is a basic overfit guard, not proof of generalization: the validation partition still needs enough independent singers and real singing examples.
- Validation loss is a selection criterion, not a calibrated accuracy measure. Greedy PER remains a diagnostic metric.
