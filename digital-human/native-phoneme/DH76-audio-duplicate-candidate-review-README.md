# DH-76 — Audio duplicate candidate review

## Purpose
DH-76 adds a CPU-only pairwise screening primitive for two audio-feature sequences whose source files have different SHA-256 hashes. It is intended to surface possible re-encoded copies of the same performance for human review.

## Method
- Input: two samples with identical `LOG_MEL` feature specifications (including extraction metadata), frame vectors, sample IDs, speaker IDs, and source-audio SHA-256 hashes.
- Per-feature-dimension z-normalization reduces sensitivity to positive per-bin gain and offset changes.
- Banded dynamic time warping compares sequences with limited timing variation and a bounded CPU budget.
- Caller must supply `maxNormalizedDistance`; there is deliberately no built-in production threshold.
- A candidate is labelled `POTENTIAL_DUPLICATE_REQUIRES_HUMAN_REVIEW`. Exact byte-identical hashes are separately labelled `EXACT_SOURCE_HASH_MATCH`.

## API
`reviewDh76AudioDuplicateCandidate({ left, right, maxNormalizedDistance, maxWarpRatio })`

## Safety and data boundaries
- DH-76 never deletes, rejects, merges, or rewrites corpus samples.
- DH-76 does not automatically change DH-74 readiness results.
- A candidate is not proof of duplicate performance; a non-candidate is not proof of distinct performances.
- Thresholds must be calibrated on representative, human-labelled positive and negative pairs from the intended feature extractor.
- The current method may miss codec changes, accompaniment, noise, cropping, different feature extractors, and substantial performance changes.
- This is a pairwise feature-sequence screening primitive, not a trained audio fingerprint model, corpus-wide index, or source-audio decoder.
- Input frames are supplied by the caller. No audio is uploaded and no external API is used.

## Candidate classification
DH-76 returns `candidateKind: EXACT_SOURCE_HASH_MATCH` for byte-identical SHA-256 inputs and `candidateKind: DTW_FEATURE_DISTANCE` for feature-sequence comparisons. The former is a separate human-review case and is not a DTW-threshold sample.

## Verification status
Eight Node tests are authored. They have NOT BEEN RUN against this branch. Synthetic invariance fixtures do not establish real-world duplicate-detection performance. Real audio corpus evaluation, threshold calibration, and browser/iPhone validation are NOT VERIFIED.
