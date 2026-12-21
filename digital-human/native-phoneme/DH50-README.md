# DH-50 — Rights-Gated Alignment Evaluation

DH-50 compares DH-47 forced-alignment output with independently reviewed gold phone intervals. It reports descriptive alignment metrics; it does not certify general model quality.

## Gold package
`aivault.dh50.gold-alignment.v1` requires:
- a stable held-out `sampleId`;
- the exact source audio SHA-256 and duration in milliseconds;
- independently reviewed `segments[]` with phone, startMs and endMs;
- `rights.consentConfirmed=true`, `rights.reviewerApproved=true`, and an evaluation-scoped `rights.usageScope`.

The evaluator also checks optional training sample IDs and source audio hashes for leakage.

## Metrics
- Phone label accuracy and per-phone confusion counts.
- Start/end boundary mean, median and P95 absolute error.
- Duration error and interval intersection-over-union.
- Gold-time coverage and alignment completeness.
- Sustained-vowel duration error when the gold annotation marks a sustained vowel or supplies a vowel viseme and duration threshold is met.

Predicted and gold intervals are paired by transcript order. This requires the same reviewed target sequence and must not be interpreted as a free-form transcript metric.

## Run
```bash
node --test digital-human/native-phoneme/dh50-alignment-evaluation.test.mjs
```

## Limits
- No gold corpus is bundled; no real-audio result or accuracy percentage is claimed.
- Metrics depend on annotation consistency and the held-out sample distribution.
- No source separation, singing classifier, perceptual human lip-sync rating or face rendering.
- A single evaluation sample is not a generalization claim.
