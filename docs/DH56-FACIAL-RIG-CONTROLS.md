# DH-56 — Facial rig control retargeter

## Purpose
DH-56 converts the DH-55 phoneme/viseme/pitch timeline into a deterministic, rig-neutral facial control timeline. It is the boundary between audio-derived viseme timing and a future 3D face renderer.

## API
`createDH56FacialRigControls({ timeline, rig, visemeControls, expressionEvents?, smoothingMs? })`

- `timeline`: DH-55 output with `frames`, `frameCount`, `frameRate`, `durationMs`, and `sourceAudioSha256`.
- `rig.controls`: caller-defined control names and numeric `min`, `max`, and `neutral` values. Optional `rig.id`.
- `visemeControls`: caller-defined mapping from DH-55 viseme labels to rig-control weights. No default mapping is bundled.
- `expressionEvents`: optional timed additive control adjustments. Values are bounded and final outputs are clamped to each control's range.
- `smoothingMs`: deterministic one-pole smoothing, 0–250 ms.

## Output and guarantees
- One named control object per source frame.
- Preserves frame timestamps and source-audio SHA-256.
- Unknown visemes remain unmapped; null visemes return controls to neutral.
- Expression events are applied only in their declared time ranges.
- Input limits: 10 minutes, 36,000 frames, 128 rig controls, 512 viseme mappings, 5,000 expression events.
- Pure JavaScript CPU implementation; no network, paid API, model download, GPU, Supabase or audio upload.

## Not included
This is **not** a mesh deformation engine, GLTF morph-target writer, WebGL/Three.js renderer, audio player or real-time microphone pipeline. It outputs the control weights a later renderer can consume. Actual facial geometry, rig compatibility, perceptual lip-sync, singing performance and iPhone Safari remain **NOT VERIFIED** until connected to a real avatar asset and tested on device.

## Verification
Node test suite: `node --test digital-human/native-phoneme/dh56-facial-rig-controls.test.mjs`.


## Mainline hardening
- Caps aggregate profile/expression weights and concurrent expression events to bound CPU work.
- Validates control ranges, viseme status, phone/pitch metadata and all frame timestamps.
- Preserves phone, phoneme status, pitch event type and median F0 in the retargeted output.
- Uses a sweep-line active-event set instead of scanning every expression event for every frame.
