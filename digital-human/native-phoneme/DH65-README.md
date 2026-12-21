# DH-65 — AIVAULT-owned CTC singing-phone recognizer

DH-65 adds a first CPU CTC acoustic model. Training consumes a sequence of DH-42/DH-49 feature frames and a human-reviewed ordered phone sequence. It does not require per-frame phone boundaries.

Each sample requires a unique sample ID, speaker ID, source audio SHA-256, LOG_MEL feature frames, phone inventory, ordered target phone sequence, and rights/annotation gates. At least three speakers are required; train, validation, and test speakers are disjoint. The rights gate records declarations only and does not independently prove consent or ownership.

The model is an AIVAULT-owned frame MLP with CTC blank class 0, forward-backward loss/posterior occupancies, CPU gradient updates, greedy collapse decoding, CPU frame inference, and SHA-256 checkpoint verification.

This is a first CTC baseline, not a finished singing recognizer. It does not decode lyric text, perform G2P, separate accompaniment, or model melisma/vibrato explicitly. Tests use a tiny synthetic corpus only. Real, rights-cleared singing data, speaker-disjoint evaluation, and browser/iPhone integration are still required.
