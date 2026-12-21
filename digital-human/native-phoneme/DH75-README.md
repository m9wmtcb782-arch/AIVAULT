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
speaker in each of train, validation, and test. With DH-65's default 70%/15%/15% speaker split and integer rounding, the
validation partition does not reach two singers until the corpus has at least
14 distinct speakers; therefore the default policy needs at least 14 singers
and 28 recordings (two per singer). The
policy is configurable, but lowering it weakens generalization evidence.

## Data boundaries
- Train normalization statistics are still fitted by DH-65 on the training
  partition only.
- Validation is used by DH-65 for epoch metrics; the test partition is not
  used for gradient updates or normalization.
- Sample IDs and source audio SHA-256 hashes remain in the result provenance.
- DH-74 counts distinct source-audio SHA-256 hashes per singer, not duplicate sample rows, and blocks a source hash assigned across different singers.
- DH-74 regression fixtures now include valid source-audio SHA-256 values and cover missing/malformed hashes and duplicate source-file hashes.\n- Hash uniqueness proves byte-distinct files only. Re-encoded copies of the same performance can have different hashes; perceptual/audio-level duplicate detection remains future work.
- Rights status is declaration-only; it is not independent legal verification.
- Passing DH-74 does not establish corpus representativeness or accuracy.

## Status
This is experimental CPU training integration, not a production recognizer.
No real singing corpus, independent accuracy result, browser/iPhone validation,
or deployment is claimed. No audio is uploaded and no external API is used.
