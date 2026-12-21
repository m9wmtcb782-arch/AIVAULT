# DH-62 — DH-52 frame-to-phone candidate segmentation

## Purpose

DH-62 groups the frame-level predictions produced by DH-52 into time-bounded candidate segments for human review. It estimates segment boundaries from adjacent frame-center midpoints and preserves candidate phone, tone, confidence, frame range and review state.

## Safety and status

- Every output segment has `status: "candidate"` and `reviewRequired: true`.
- Candidate labels are named `candidatePhone` / `candidateTone`; the output intentionally omits the `phone` / `tone` fields consumed by DH-55.
- It never emits `aligned`, never approves a pronunciation, and never writes candidates into the DH-59 `phoneSegments` field.
- The DH-59 lab can import a DH-48 checkpoint, run DH-52 locally, and preview DH-62 candidates. The candidate JSON remains separate from manually reviewed annotations.
- DH-48 SHA-256 verification checks checkpoint integrity only. It does not establish model accuracy, trusted provenance, or independent weight verification.

## Not included

DH-62 is not CTC decoding, transcript decoding, ASR, forced alignment, lyric transcription, source separation, or singing-quality evaluation. It does not resolve polyphonic accompaniment, melisma, vibrato, coarticulation, or tone sandhi. Real Mandarin singing data and iPhone Safari remain REQUIRES TEST.

## Local-only behavior

The DH-59 page decodes the selected audio and imports the selected checkpoint in the browser. No audio or checkpoint is uploaded, and candidate results are not persisted automatically.

## Tests

- Node regression tests cover schema validation, run grouping, midpoint boundaries, low-confidence handling, unknown frames, gap splitting and the no-auto-approval invariant.
- The existing DH-51 Chromium smoke test is extended to train a synthetic local GRU, export its DH-48 checkpoint, then run DH-52 and DH-62 in the DH-59 browser lab. This verifies integration only; synthetic data does not establish real-world recognition accuracy.
