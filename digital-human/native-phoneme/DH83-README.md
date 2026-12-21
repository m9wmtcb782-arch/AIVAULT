# DH-83 — Human-reviewed phone-duration prior compiler

DH-83 derives per-phone log-normal duration priors from approved DH-39 annotation boundaries. It is a statistical compiler, not a neural network and not a singing-duration recognizer.

## API
`compileDh83PhoneDurationPrior(manifest, options)`

Every phone must have at least two reviewed duration observations from at least two distinct speakers by default. Under-observed phones are rejected rather than assigned invented fallback statistics. The output can be passed directly to DH-74 and DH-75.

The manifest must declare consent and training use. Those declarations are checked, not independently verified. Audio is not read, uploaded, stored, or sent to a backend. Every derived prior and downstream alignment remains a candidate requiring human review.

No paid API, external model weights, Supabase, or network inference.

## Recording-domain gate
Only `recording.mode === "singing"` contributes to singing duration priors by default. `speech` is excluded; `mixed` is excluded unless the caller explicitly passes `{ includeMixed: true }` to `compileDh83PhoneDurationPrior`. Accepted recording modes are recorded in the output provenance.
