# DH-82 — Playback clock drift and frame cadence profiler

DH-82 measures the relationship between the HTML audio clock and the time applied to the glTF animation. It is a timing profiler, not a speech or singing accuracy metric.

## Measurements

- Signed and absolute audio-to-animation clock drift in milliseconds.
- Frame interval mean, p50, p95 and maximum.
- Estimated FPS from measured wall-clock intervals.
- Estimated dropped-frame count based on the configured target frame rate.
- Discontinuity count for explicit seeks.
- Sample count and truncation state.

## Operation

- The caller supplies audio time, animation time and a monotonic wall-clock timestamp for each animation frame.
- Call markDiscontinuity after a seek or intentional timeline jump so the profiler does not treat it as a dropped frame.
- reset starts a new playback measurement session.
- exportReport binds the report to source-audio SHA-256, exported-GLB SHA-256 and optional source-model Git Blob SHA-1.
- Samples are bounded by maxSamples to cap memory.

## Status semantics

- INSUFFICIENT_SAMPLES: fewer than two samples or no measurable frame interval.
- WITHIN_CONFIGURED_THRESHOLDS: the measured p95 drift and frame interval are within the caller's configured limits.
- REQUIRES_REVIEW: thresholds exceeded or the sample buffer was truncated.

WITHIN_CONFIGURED_THRESHOLDS is not a performance guarantee or production certification. Dropped-frame counts are estimates from wall-clock gaps, not direct GPU telemetry.

## Guardrails

- No user-agent fingerprinting, device identifiers, upload, persistence, localStorage, backend, Supabase or paid API.
- The caller chooses target frame rate and thresholds; DH-82 does not hardcode a device acceptance standard.
- Timing results do not establish phoneme recognition accuracy, natural lip-sync, or audio/video recording synchronization.
- Real iPhone Safari measurements are still required before claiming mobile playback performance.

## Verification

Node tests cover cadence, drift, discontinuities, backward clock rejection, memory bounds, export provenance, reset and immutable samples. Synthetic timestamps are not real device benchmarks.
