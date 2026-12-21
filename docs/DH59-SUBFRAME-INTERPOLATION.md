# DH-59 — Sub-frame facial control interpolation

## Purpose
DH-59 computes continuous facial control values between adjacent DH-56 frames using the external media playhead. Unlike DH-58's frame-step synchronizer, it is intended to be sampled on every host animation tick so mouth and expression controls do not remain frozen for an entire source frame interval.

## API
`createDH59SubframeInterpolator({ audioClock, timeline, expectedSourceAudioSha256, applyFrame, presentationOffsetMs? })`

- Reads `audioClock.currentTime` in seconds and converts it to milliseconds.
- Finds the surrounding control frames by binary search.
- Linearly interpolates all numeric controls.
- Preserves discrete metadata from the lower frame and attaches `interpolation` metadata.
- Calls `applyFrame` on every `sample()` call; host controls the render loop.
- Optional signed `presentationOffsetMs` (-250 to +250) shifts the visual timeline. Positive values advance the facial pose. This must be calibrated by the host; it is not an automatically measured latency correction.

## Guarantees
- Source audio SHA-256 must match.
- Every frame must contain the same finite numeric control keys.
- Seeks and playback-rate changes are handled by sampling the current playhead each tick.
- Pure JavaScript CPU, O(log n) frame lookup, maximum 36,000 frames / 10 minutes.
- Integrates with DH-57's `binding.apply(frame)`.

## Limits
- The host owns media playback and requestAnimationFrame/render scheduling.
- Linear interpolation is not a learned coarticulation or muscle-motion model. Discrete viseme labels are taken from the lower frame.
- Does not create AudioContext, decode audio, estimate output latency, load GLTF, or render WebGL.
- Real device timing, visual quality, audio output latency calibration, singing performance and iPhone Safari remain NOT VERIFIED.
