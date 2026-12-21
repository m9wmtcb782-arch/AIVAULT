# DH-75 — CTC training readiness integration

## Purpose
DH-75 wires the DH-74 speaker-diverse corpus readiness gate into the DH-65
CPU CTC trainer. The gate is evaluated against a deterministic reproduction
of the exact speaker split that DH-65 will create. A blocked gate returns
without invoking training.

## API
- `createDh75ExpectedSplitManifest(samples, splitOptions)`
- `trainDh75ReadyCtcModel({ samples, options, readinessPolicy })`

The default DH-74 policy requires at least two speakers and two recordings per
speaker in each of train, validation, and test. This means the default split
normally needs at least six distinct speakers and twelve recordings. The
policy is configurable, but lowering it weakens generalization evidence.

## Data boundaries
- Train normalization statistics are still fitted by DH-65 on the training
  partition only.
- Validation is used by DH-65 for epoch metrics; the test partition is not
  used for gradient updates or normalization.
- Sample IDs and source audio SHA-256 hashes remain in the result provenance.
- Rights status is declaration-only; it is not independent legal verification.
- Passing DH-74 does not establish corpus representativeness or accuracy.

## Status
This is experimental CPU training integration, not a production recognizer.
No real singing corpus, independent accuracy result, browser/iPhone validation,
or deployment is claimed. No audio is uploaded and no external API is used.
