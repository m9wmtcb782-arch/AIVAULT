# DH-62 — Rights-Gated Reference-Based Separation Evaluation

DH-62 evaluates DH-60 candidate outputs against independently supplied, isolated vocal and accompaniment references from the exact original mixture.

## API

\`evaluateDH62Separation(separation, reference, { sampleId, mixturePcm })\`

The reference must declare consent, reviewer approval, \`SEPARATION_EVALUATION\` scope, rights basis/evidence reference, sample identity, source hash and isolated stem hashes. Caller-provided approval is validated but not independently authenticated.

## Metrics

- SI-SDR: scale-invariant target reconstruction.
- SDR: scale-dependent target error.
- SIR: target vs other-source projection.
- SAR: projected sources vs residual artifacts.
- Mixture consistency: sum of both candidate stems vs original mixture.

These are objective waveform metrics, not perceptual listening scores. Reference stems must be sample-aligned and independently isolated. Highly correlated reference stems are rejected because source attribution becomes ill-conditioned.

## Test

\`node --test digital-human/native-phoneme/dh62-rights-gated-separation-evaluation.test.mjs\`

Synthetic tests cover ideal separation, accompaniment leakage, rights gates, provenance, source independence and length checks. Real rights-cleared song evaluation, aggregate benchmark reports and listening tests remain REQUIRES TEST.
