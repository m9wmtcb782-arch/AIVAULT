# DH-60 — Viseme coarticulation control timeline

## Purpose
DH-60 turns caller-supplied DH-55 phone segments into a smoother facial-control timeline. Each mapped viseme receives an anticipatory attack and a release envelope. Adjacent envelopes overlap and blend, reducing abrupt mouth-shape changes at phoneme boundaries.

## API
`createDH60VisemeCoarticulationTimeline({ phonemeTimeline, rig, visemeControls, frameRate?, anticipationMs?, releaseMs? })`

- `phonemeTimeline`: DH-55 output, including `phonemes`, duration and source audio SHA-256.
- `rig.controls`: caller-defined control names, ranges and neutral values.
- `visemeControls`: caller-defined viseme-to-control weights.
- `anticipationMs` and `releaseMs`: 0–250ms deterministic transition windows (defaults 70ms and 90ms).
- Output frames carry the same source hash and numeric `controls` shape consumed by DH-59 and DH-57.

## Behavior
- Uses smoothstep attack/release envelopes.
- Overlapping mapped visemes are normalized and blended; residual weight is assigned to rig-neutral values.
- Unresolved or unmapped phones remain neutral.
- Dominant viseme/phone are retained as metadata; all active transition weights are also exposed.
- Deterministic CPU JavaScript, 24–60fps, up to 10 minutes / 36,000 frames.

## Limits
- No G2P, ASR, forced alignment, phoneme boundary correction or learned coarticulation.
- Mapping and rig controls must be supplied by the caller; no fabricated default mouth map.
- This is a control timeline, not mesh deformation, WebGL rendering, audio playback or an iPhone Safari validation.
