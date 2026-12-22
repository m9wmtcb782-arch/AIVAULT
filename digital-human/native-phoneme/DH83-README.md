# DH-83 — Human-reviewed phone-duration prior compiler

DH-83 derives per-phone log-normal duration priors from approved DH-39 annotation boundaries. It is a statistical compiler, not a neural network and not a singing-duration recognizer.

## API
`compileDh83PhoneDurationPrior(manifest, options)`

Every phone must have at least two reviewed duration observations from at least two distinct speakers by default. Under-observed phones are rejected rather than assigned invented fallback statistics. The output can be passed directly to DH-74 and DH-75.

The manifest must declare consent and training use. Those declarations are checked, not independently verified. Audio is not read, uploaded, stored, or sent to a backend. Every derived prior and downstream alignment remains a candidate requiring human review.

No paid API, external model weights, Supabase, or network inference.

## Recording-domain gate
Only `recording.mode === "singing"` contributes to singing duration priors by default. `speech` is excluded; `mixed` is excluded unless the caller explicitly passes `{ includeMixed: true }` to `compileDh83PhoneDurationPrior`. Accepted recording modes are recorded in the output provenance.


## Speaker-disjoint evaluation safety (added in this PR revision)
- `compileDh83PhoneDurationPriorForTrainingSplit(manifest, trainingResult.splitManifest)` consumes the DH-78 split manifest, including per-partition sample IDs, speaker IDs, and source-audio SHA-256 values emitted by the trainer.
- It rejects overlapping speaker, sample-ID, and audio-hash partitions; checks every sample ID, speaker ID, and audio hash against the DH-39 manifest; and verifies that every DH-78 training speaker contributes approved singing annotations.
- A bare caller-supplied `leakageChecked: true` flag is insufficient. The sample-provenance arrays must be present and match the manifest. This is consistency checking, not a cryptographic signature of the trainer.
- Validation and test singers are excluded from the duration prior. This prevents their reviewed phone-duration labels from leaking into a held-out alignment evaluation.
- The direct `compileDh83PhoneDurationPrior(manifest)` API remains available for exploratory use, but is explicitly marked `UNSCOPED_ALL_APPROVED_SINGING_SPEAKERS`; do not use that result for held-out singer evaluation.
- The default requirement of at least two speakers per phone means the DH-78 training partition must contain at least two singers, and each phone must be reviewed for both. This is not the only corpus gate: DH-78's default readiness policy requires at least two singers and two recordings per singer in each of the train, validation, and test partitions. Under the current deterministic 70/15/15 split, the combined default gates therefore require at least 14 singers and 28 recordings, plus adequate per-phone coverage in the training partition. Four singers are only the theoretical minimum for the DH-83 two-training-speaker condition, not enough to pass DH-78's default readiness policy.


## Explicit recording-domain rights scope
- Singing annotations require the exact `singing_model_training` usage-scope declaration.
- Mixed recordings require `includeMixed: true` and the separate `mixed_speech_singing_model_training` declaration.
- Speech-only or generic training scope does not authorize singing-duration prior estimation. No substring-based inference of rights is performed.
