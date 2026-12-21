# DH-58 — Audio / Viseme Presentation Clock Synchronization

## Purpose
DH-58 is a deterministic CPU clock layer that maps an externally supplied audio output clock and monotonic clock to the DH-48 viseme timeline. It handles first anchoring, pause/resume, seek, output latency, drift detection and re-anchoring after discontinuities.

## API
- `createDH58Clock(options)`
- `anchorDH58Clock(clock, sample)`
- `pauseDH58Clock(clock, sample)`
- `resumeDH58Clock(clock, sample)`
- `seekDH58Clock(clock, sample)`
- `sampleDH58Clock(clock, sample, timeline)`
- `getDH58VisemeFrame(timeline, presentationTimeSeconds)`

The host browser must supply `audioTimeSeconds` and `monotonicTimeMs` from a consistent playback session. A browser integration may obtain output timestamps from Web Audio's output timestamp facility or a media-element clock adapter. DH-58 itself does not access browser globals, create timers, or own the audio device.

## Sync behavior
- Presentation time = observed output audio time minus configured output latency.
- A monotonic-clock prediction is compared with observed audio time.
- Drift beyond the configured threshold reports `REANCHORED_AFTER_DRIFT` and resets the anchor.
- Pause freezes at the latest observed presentation time; resume and seek require fresh anchors.
- Keyframe sampling uses binary search and linear interpolation between neighboring keyframes.

## Guardrails and limitations
- No automatic audio playback, microphone capture, codec decode, ASR, source separation or model training.
- No claim of perceptual lip-sync quality; the browser must validate real output timestamp semantics and device latency.
- Does not alter DH-48 timeline or DH-55 review data.
- No network calls, paid APIs, CUDA, Supabase, workflow edits, existing roles/functions or second-base changes.

## Validation
Nine synthetic Node tests are authored. Execution on this exact PR head is NOT VERIFIED. Browser/iPhone audio-output timestamp integration, Bluetooth latency and real singing playback remain REQUIRES TEST.

## Rollback
Close this PR or revert its three commits. No production branch is changed.
