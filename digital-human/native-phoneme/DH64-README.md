# DH-64 — Dark Star Visual Viseme Calibration Workbench

DH-64 adds a local, human-operated calibration layer to the existing Dark Star GLB lab.

## What it does
- Validates the candidate mapping set against the exact Dark Star GLB SHA-1.
- Checks candidate phone uniqueness, profile references, the existing 27 morph-channel bindings, and finite weights in the `[0, 1]` range.
- Allows a reviewer/operator to choose a provisional viseme and adjust its face/teeth morph weights against the real loaded GLB.
- Supports resetting a profile and exporting a JSON calibration draft.

## What it does not do
- It does not infer a mouth shape from audio, video, phonemes, or singing.
- It does not train or run a neural model.
- It does not approve candidate mappings.
- It does not assert rights, consent, reviewer identity, or corpus evidence.
- It does not upload or persist audio, annotations, or calibration data.

Every export is marked `DRAFT_NOT_APPROVED`, sets `approvalEligible: false`, and keeps `reviewEvidence` and `corpusEvidence` null. All source phone entries remain `candidate` and must pass the separate DH-39 evidence gate before any future production approval.

## Validation
- Node unit tests cover asset pinning, channel/weight validation, duplicate phones, mutation isolation, profile reset, and non-approval export.
- The existing DH-59 Chromium smoke test exercises the actual GLB, candidate-map preview, slider update, reset, and export action.
- Real human singing samples, perceptual mouth-shape review, and iPhone Safari remain `REQUIRES TEST`.
