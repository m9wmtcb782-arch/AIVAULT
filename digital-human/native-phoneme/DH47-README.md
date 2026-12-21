# DH-47 — Rights-Gated Acoustic Model Evaluation

DH-47 evaluates DH-46 frame-level phone predictions against separately reviewed DH-39 recordings.

## Requirements
- A trained DH-46 model.
- Held-out DH-39 samples marked approved with reviewer metadata.
- Explicit consent and an evaluation-specific usage scope.
- DH-42 features bound to the same source audio SHA-256, sample rate, and duration.
- Held-out sample IDs and audio hashes disjoint from DH-46 training provenance.

## Metrics
- Frame accuracy across all manually labelled frames.
- Accepted-frame accuracy and coverage when a raw softmax-score threshold is applied.
- Exact-sample frame accuracy (every labelled frame in the sample must match).
- Per-phone accuracy and confusion counts.
- Rejected frame counts.

## Limits
- The softmax score is uncalibrated; the threshold is only a rejection control, not a probability guarantee.
- Speaker independence is NOT VERIFIED because the model intentionally does not retain speaker identifiers.
- Sample/audio hash disjointness does not prove that different recordings are independent speakers.
- Synthetic fixtures validate the evaluation code path only; they are not speech or singing accuracy results.
- No real Mandarin speech or singing corpus has been evaluated yet.

## CLI

```bash
node tools/digital-human/evaluate_dh47_acoustic_model.mjs model.json heldout-manifest.json report.json
```
