# DH-56 — Singing corpus coverage audit

## Purpose
DH-56 audits the coverage of a DH-39 rights-cleared singing corpus using separately reviewed recording metadata. It reports observed categories and gaps without generating or estimating missing sample counts.

## API
`auditDH56SingingCorpusCoverage({ manifest, split, profiles })`

- `manifest`: valid DH-39 manifest.
- `split`: speaker-disjoint holdout with exact train/test sample and speaker ID mappings.
- `profiles`: optional partial array of human-reviewed profiles, one per sample:
  - `sampleId`, `sourceAudioSha256`
  - `recordingKind`: `real_recording` or `synthetic`
  - `accompaniment`: `none`, `low`, `medium`, `high`
  - `techniques`: any unique subset of `vibrato`, `melisma`, `portamento`, `ornamentation`, `legato`, `staccato`
  - `vocalRange`: `low`, `mid`, `high`, `unknown`
  - `environment`: `studio`, `live`, `home`, `other`
  - `reviewerId`, `reviewedOn` (YYYY-MM-DD)

A profile must bind to the manifest audio SHA-256 and an eligible approved singing/mixed sample with explicit evaluation usage scope and confirmed consent. Missing profiles are reported as gaps rather than silently omitted.

## Report
- Profile coverage rate and missing sample IDs.
- Real-recording and synthetic totals reported separately.
- Counts of unique pseudonymous speakers by condition.
- Accompaniment, vocal-range, environment and singing-technique category coverage.
- Unobserved categories in the real-recording subset.
- Explicit claims: no audio analysis, no vocal-trait inference, no accuracy established.

## Interpretation
- A category with a nonzero count is only observed, not necessarily sufficiently represented.
- Metadata labels are human-reviewed declarations; this module does not independently verify accompaniment, pitch range or technique from waveforms.
- Synthetic samples never count toward real-recording coverage.
- SHA-256 is compared as a caller-supplied provenance binding; this module does not independently hash audio bytes.
- No minimum quotas are fabricated. Research owners must define sample-size targets before treating coverage as adequate.

## Validation
`node --test digital-human/native-phoneme/dh56-singing-corpus-coverage.test.mjs`
