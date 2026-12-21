# DH-54 — Rights-gated singing benchmark evaluator

## Purpose
DH-54 evaluates supplied singing-recognition/alignment predictions against approved DH-39 phone annotations and separately human-reviewed frame references. It reports independent measures rather than collapsing them into one score.

## Metrics
- Phone error rate (PER) and exact phone-sequence match.
- Phone-transition boundary precision, recall, F1, and mean absolute timing error within a configurable tolerance.
- Voiced-frame precision, recall, F1, including unmatched predicted/reference frames.
- Fundamental-frequency mean absolute error in cents and count within a configurable cents tolerance.
- Vibrato-event precision, recall, and F1.
- Overall and per-pseudonymous-speaker aggregates.

## Data gates
- DH-39 manifest must validate.
- Every evaluated sample must have approved annotations, confirmed consent, singing/mixed mode, and explicit `evaluation` usage scope.
- Train/test samples and speaker IDs must be disjoint and map exactly to the manifest.
- Every held-out prediction and reference must bind to the manifest's source audio SHA-256.
- Frame-level reference labels require reviewer ID and review date.
- No test-set sample may be omitted or evaluated more than once.

## API
`evaluateDH54SingingBenchmark({ manifest, split, references, predictions }, options)`

- `references`: `{ sampleId, sourceAudioSha256, reviewerId, reviewedOn, frames }`
- `predictions`: `{ sampleId, sourceAudioSha256, units, frames }`
- Frame fields: `centerMs`, `voiced`, optional `f0Hz`, optional `vibrato` (reference) / `vibratoDetected` (prediction).
- Defaults: 50ms phone-boundary tolerance, 20ms frame matching tolerance, 50 cents pitch tolerance.

## Validation
`node --test digital-human/native-phoneme/dh54-singing-benchmark-evaluator.test.mjs`

## Explicit limits
- This is an evaluator, not an inference or training engine.
- The result cannot establish real-world accuracy unless populated with sufficient rights-cleared, human-reviewed, real singing data.
- Synthetic CI fixtures validate metric implementation only.
- A good phone score does not prove good lyric timing, voice separation, Mandarin tone perception, or lip synchronization.
- Per-speaker reporting uses pseudonymous IDs and does not identify speakers.
