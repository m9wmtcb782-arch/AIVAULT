# DH-50 — Rights-Gated Forced-Alignment Evaluation

DH-50 compares DH-47's forced-alignment intervals with independently reviewed gold intervals.

**Important distinction:** DH-47 receives the target phone sequence from the text/pronunciation model. It does not recognize phone identities from audio. Therefore DH-50 does not report phoneme recognition accuracy. It reports target-sequence consistency and alignment timing.

## Gold package
`aivault.dh50.gold-alignment.v1` requires:
- stable held-out `sampleId`;
- source audio SHA-256 and duration in milliseconds;
- independently reviewed `segments[]` with unique `targetIndex`, phone, startMs and endMs;
- `rights.consentConfirmed=true`, `rights.reviewerApproved=true`, and evaluation-scoped `rights.usageScope`.

Prediction and gold intervals are paired by `targetIndex`, not array position. Missing and extra target indices are reported explicitly.

## Metrics
- Target phone sequence agreement (NOT phoneme recognition accuracy).
- Start/end boundary mean, median and P95 absolute error.
- Interval IoU, gold-time coverage, duration error and alignment completeness.
- Sustained-vowel duration error for explicitly marked gold intervals.
- Per-phone timing summaries and source-audio/training leakage checks.

## Run
```bash
node --test digital-human/native-phoneme/dh50-alignment-evaluation.test.mjs
```

## Limits
No gold corpus is bundled, so no real-audio result or accuracy percentage is claimed. Metrics depend on annotation consistency. No source separation, singing classifier, human perceptual lip-sync rating or face rendering. A single sample is not a generalization claim.
