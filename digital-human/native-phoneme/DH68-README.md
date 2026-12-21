# DH-68 — DH-40 to DH-66 CTC sequence compiler

Purpose: convert a locally exported DH-40 annotation document plus full-recording DH-42/DH-44 Mel frames into the sequence-level sample schema accepted by DH-66.

DH-47 filters Mel frames to those with frame-level phone labels. CTC needs the full frame sequence plus an ordered phone sequence, without frame-level phone boundaries. DH-68 therefore consumes the complete spectrum timeline and derives ordered phone IDs from reviewed DH-40 phoneme units. It does not reuse DH-47 filtered frames.

Inputs: DH-40 JSON, DH-42/DH-44 spectrum object, matching source audio SHA-256, explicit phone inventory. Requires approved annotation, annotator/reviewer IDs, pseudonymous speaker ID, rights basis/evidence reference/training scope/consent declaration. Requires matching sample rate, duration, frame timing and Mel dimension.

Output: DH66_REVIEWED_SEQUENCE_SAMPLE with DH-49-style context windows and ordered phoneIds. Non-phone events (breath, sustain, vibrato, melisma, other) are excluded from the phone sequence.

Local-only pure JavaScript; no network, database or upload. No recognition, forced alignment, training or accuracy claim. Rights/consent are declarations only. DH-40 exports NOT_DECLARED rights by default; truthful training-rights metadata must be supplied before acceptance.

Verification: synthetic unit tests only. Real recordings, browser/iPhone operation, corpus quality and model accuracy remain unverified.
