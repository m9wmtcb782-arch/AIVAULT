# DH-47 — Local phoneme training-frame compiler

- Converts DH-39-style approved, rights-declared phone annotations into DH-42 log-Mel frame targets.
- Requires matching audio SHA-256, sample rate/duration, approved annotation, annotator/reviewer provenance, explicit usage scope and consent declaration.
- Uses a boundary guard and confidence threshold to exclude uncertain training frames.
- Exports feature vectors and phone/tone labels only; raw audio is not uploaded or returned.
- This is dataset preparation only. No model training, inference, accuracy claim, or deployment.
- Rights flags are declarations and are not independent legal verification.
- Synthetic tests only; real corpus validation and privacy/rights review remain REQUIRES TEST.
