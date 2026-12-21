# DH-63 — Explainable singing error diagnostics

## API
`analyzeDH63SingingErrors(dh62Report, { profiles })`

Consumes the DH-62 report and the same reviewed profile metadata supplied to DH-62.

## Outputs
- Overall summary recalculated from DH-54 per-sample rows.
- Per-sample discrepancies ranked by number of observed non-perfect metrics.
- Findings for phone sequence error, phone boundary mismatch, voiced/unvoiced mismatch, pitch deviation, vibrato mismatch, and unmatched frames.
- Descriptive metric summaries grouped by real-recording accompaniment, vocal range, recording environment, and singing techniques.
- Missing benchmark profile IDs.

## Interpretation
- A finding means the metric differs from a perfect score; it is not a validated failure threshold.
- Findings do not identify phone substitutions, insertions, deletions or acoustic root causes.
- Condition strata are descriptive only. Small or confounded groups do not support causal claims.
- Synthetic samples are excluded from real-recording condition strata.
- Missing profiles are reported, never assigned invented labels.

## Limits
- No model inference, retraining, waveform analysis, ASR, vocal isolation, upload, or persistence.
- The analysis depends on caller-supplied DH-62 output and human-reviewed metadata.
- Source-audio hash declarations are not independently recomputed here.
- Real-world singing accuracy remains NOT VERIFIED.

## Test
`node --test digital-human/native-phoneme/dh63-singing-error-diagnostics.test.mjs`
