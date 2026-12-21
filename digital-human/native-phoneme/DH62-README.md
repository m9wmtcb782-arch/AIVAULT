# DH-62 — Integrated singing benchmark console

## Purpose
DH-62 combines the DH-54 rights-gated singing benchmark with the DH-56 reviewed corpus coverage audit and exposes both through the local browser workbench at `digital-human/singing-benchmark-lab.html`.

## JSON bundle
Required:
- `manifest`: DH-39 approved corpus manifest.
- `split`: speaker-disjoint holdout with exact train/test sample and speaker IDs.
- `references`: held-out human-reviewed phone/frame references.
- `predictions`: held-out model predictions. Each item may be a direct DH-54 prediction or a DH-61 adapter result.

Optional:
- `profiles`: human-reviewed metadata profiles used by DH-56. If omitted, DH-56 reports every eligible sample as missing profile metadata; it does not fabricate coverage.
- `options`: DH-54 metric tolerances.

## DH-61 adapter compatibility
A DH-61 adapter result is accepted only when:
- `schema` equals `aivault.dh61.nmf-benchmark-prediction-adapter.v1`.
- `benchmarkPrediction` is present (requires caller-supplied alignment).
- Outer and nested sample IDs and source audio SHA-256 declarations match.

DH-61 candidate-stem F0 and frames are not proof of vocal isolation. The NMF candidate may retain accompaniment or artifacts. DH-62 only scores the supplied prediction; it does not run DH-60/DH-61 or perform ASR/alignment.

## Outputs
- `benchmark`: DH-54 phone error rate, boundary F1, voiced F1, pitch cents error, vibrato F1, per-speaker breakdown.
- `corpusCoverage`: DH-56 profile coverage, real-vs-synthetic counts, accompaniment, technique, vocal range, environment, and unobserved categories.
- `predictionSources`: counts direct DH-54 predictions vs DH-61 adapted predictions.
- `claims`: explicitly states no model inference/training and no real-world accuracy claim.

## Privacy and limitations
- Browser-only JSON processing; no audio upload, network API, database, or persistence.
- Source SHA-256 is compared as a caller-supplied binding, not independently recomputed from audio bytes.
- Human-reviewed metadata labels are not acoustically verified.
- Synthetic data are reported separately from real recordings.
- Real singing, accompaniment leakage, vibrato, melisma, and iPhone Safari remain REQUIRES TEST.

## Tests
`node --test digital-human/native-phoneme/dh54-singing-benchmark-evaluator.test.mjs digital-human/native-phoneme/dh55-singing-benchmark-workbench.test.mjs digital-human/native-phoneme/dh56-singing-corpus-coverage.test.mjs digital-human/native-phoneme/dh62-integrated-singing-benchmark.test.mjs`
