# DH-84 — DH-82 profiler integration in the local GLB playback UI

DH-84 integrates the reusable DH-82 timing profiler into the DH-81 local GLB playback workbench.

## UI behavior

- The operator chooses a target frame-rate baseline (30 or 60 FPS), a maximum clock-drift threshold and a maximum frame-interval threshold.
- Pressing "play from start and measure" creates a fresh DH-82 session and starts local audio playback.
- Each requestAnimationFrame tick records audio.currentTime, the animation time applied to Three.js AnimationMixer and performance.now().
- DOM metric summaries are throttled to reduce measurement overhead; the morph animation itself continues rendering each frame.
- Seek events mark an explicit discontinuity so a deliberate seek is not counted as a backward clock failure or dropped frame.
- Pause/ended events render the final summary.
- The operator can export a JSON report bound to source-audio SHA-256, exported-GLB SHA-256 and the source model Git Blob SHA-1.

## Report fields

The report includes measured sample count, estimated FPS, frame-interval mean/p50/p95/max, signed/absolute audio-animation drift, p95/max drift, estimated dropped frames, discontinuity count, truncation state and the exact configured thresholds.

## Guardrails

- No automatic quality grade: the only positive state is WITHIN_CONFIGURED_THRESHOLDS.
- A caller-configured threshold is not a device standard.
- The profiler measures timing only; it does not measure phoneme correctness, natural singing lip-sync or recording synchronization.
- No upload, persistence, localStorage, backend, Supabase or device fingerprinting.
- Real iPhone Safari measurements remain REQUIRES TEST.
