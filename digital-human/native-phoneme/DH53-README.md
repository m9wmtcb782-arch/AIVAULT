# DH-53 — Audio-clock mouth synchronizer

## Purpose
Drive DH-52 morph-target weights from the real audio element playback clock.

## API
`createDH53AudioSyncController({ audio, mesh, binding, timeline, scheduler, onFrame, onState })`

- `play()` delegates to the audio element and starts frame sampling.
- `pause()` stops the frame loop and samples the paused playhead.
- `seek(seconds)` seeks the audio element and immediately samples the new position.
- `syncNow()` manually samples the current audio clock.
- `dispose()` removes listeners, cancels scheduled frames and clears morph weights.

The scheduler is injected so tests can control frame progression; browser callers can supply requestAnimationFrame/cancelAnimationFrame wrappers.

## Guarantees
- Audio `currentTime` is the single timing source.
- Playback frames sample DH-52 and apply morph weights.
- Pause, seek, ended and dispose are handled.
- Frame loop is cancelled while paused or disposed.

## Limitations
- This controller expects an already-loaded audio element and an already-loaded GLTF mesh.
- It does not load or decode audio, load GLB, create morph targets, or infer a face-specific viseme map.
- Actual browser rendering and iPhone Safari behavior remain REQUIRES TEST.
- Audio-to-visual latency has not been measured on real devices.
