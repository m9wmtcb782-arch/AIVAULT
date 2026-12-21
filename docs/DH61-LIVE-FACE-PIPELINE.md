# DH-61 — Live facial pipeline composer

## Purpose
DH-61 composes the previously separate stages into one host-facing runtime:
1. DH-60 creates a caller-mapped coarticulation control timeline from DH-55 phone segments.
2. DH-59 samples and interpolates that timeline against the external media playhead.
3. DH-57 writes the interpolated control values into caller-supplied morph-target meshes.

## API
`createDH61LiveFacePipeline({ audioClock, phonemeTimeline, rig, visemeControls, targets, expectedSourceAudioSha256, ... })`

- Call `pipeline.sample()` from the host's animation/render loop.
- `pipeline.getTimelineSummary()` exposes frame count and coarticulation diagnostics.
- `pipeline.getStatus()` exposes interpolator and binding status.
- `pipeline.dispose({ restoreBaseline: true })` restores original morph target values by default.

## Guarantees
- Checks expected source audio SHA-256 before building the pipeline.
- DH-57 strict binding prevalidates mesh targets before the first frame is written.
- If construction fails after binding, the binding is disposed and baseline restored.
- Uses CPU JavaScript; no network, paid API, GPU or model call.

## Limits
- Caller must provide already-aligned phone segments, rig control ranges, viseme maps, loaded morph-target meshes and an audio clock.
- Host owns audio playback, requestAnimationFrame/render scheduling and actual GLTF/WebGL.
- No G2P, ASR, forced alignment, automatic viseme mapping or real-time audio latency measurement.
- CI uses synthetic timelines and mock meshes. Real GLTF, human singing, visual quality, audio-device latency and iPhone Safari remain NOT VERIFIED.
