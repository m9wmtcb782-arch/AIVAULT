# DH-58 — Audio clock / facial timeline synchronization

## Purpose
DH-58 synchronizes a DH-56 facial-control timeline to an external audio media clock. The host supplies an HTMLMediaElement-compatible object (read-only `currentTime`, `playbackRate`, `paused`, `ended`) and an `applyFrame(frame)` callback. The callback can be DH-57's morph-target adapter.

## API
`createDH58AudioClockSync({ audioClock, timeline, expectedSourceAudioSha256, applyFrame })`

- `sample()`: read the current media playhead and choose the latest frame whose `timeMs` is not later than the playhead. Binary search is used.
- `sample({ force: true })`: reapply the current frame, useful after renderer recovery.
- `reset()`: clear frame deduplication, so the next sample reapplies.
- `dispose()`: stop future sampling; it does not stop or modify media.
- `getStatus()`: return synchronizer state.

## Guarantees
- Source audio SHA-256 must match the timeline's source hash.
- Supports forward playback, backward/forward seeking, paused sampling, playback-rate changes and end-of-track clamping.
- Does not reapply an unchanged frame unless forced.
- Renderer callback failure does not mark a frame as successfully applied.
- Pure JS CPU; O(log n) frame lookup; maximum 36,000 frames / 10 minutes.

## Integration pattern
The application owns media playback and its animation loop. On each animation tick, call `sync.sample()`; pass its `applyFrame` callback to DH-57's `binding.apply(frame)`. This keeps playback controls, rendering lifecycle and synchronization core separately testable.

## Limits
DH-58 does not call `play()` or `pause()`, create AudioContext, schedule requestAnimationFrame, decode audio, load GLTF, or render WebGL. It selects the latest due frame; it does not interpolate between frames. End-of-track behavior holds the last available frame. Real browser media clocks, visual latency, audio-device output latency, singing lip-sync and iPhone Safari remain NOT VERIFIED.
