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
- `compileDh83PhoneDurationPriorForTrainingSplit(manifest, trainingResult.splitManifest)` consumes the exact `splitManifest` emitted by DH-78 and fits duration priors only on the `train` speaker partition.
- It rejects overlapping train/validation/test speaker partitions and verifies that every DH-78 training speaker contributes approved singing annotations.
- Validation and test singers are excluded from the duration prior. This prevents their reviewed phone-duration labels from leaking into a held-out alignment evaluation.
- The direct `compileDh83PhoneDurationPrior(manifest)` API remains available for exploratory use, but is explicitly marked `UNSCOPED_ALL_APPROVED_SINGING_SPEAKERS`; do not use that result for held-out singer evaluation.
- The default requirement of at least two speakers per phone means the DH-78 training partition must contain at least two singers, and each phone must be reviewed for both. With the current 70/15/15 split, a three-singer corpus cannot satisfy this gate; four or more singers are needed at minimum, with adequate phone coverage.
