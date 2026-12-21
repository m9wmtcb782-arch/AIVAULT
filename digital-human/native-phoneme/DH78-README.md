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

