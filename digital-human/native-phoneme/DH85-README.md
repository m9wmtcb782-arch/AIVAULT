# DH-85 — Local audio/video and avatar A/B comparison evidence

DH-85 extends the DH-81 playback workbench with a local reference-video view synchronized against the source audio and exported GLB animation.

## Workflow

1. Load a DH-73 GLB and the matching source audio; DH-81 verifies both provenance hashes.
2. Load a local reference singing video; DH-85 computes its SHA-256 and reads its duration.
3. Set a manual video offset in milliseconds and a clock-correction tolerance.
4. Start playback; the audio element remains the single time source for the avatar animation and reference video.
5. DH-85 compares the desired video time (audio time + manual offset) with the video element time and seeks the video when the difference exceeds the configured tolerance.
6. Pause and record up to 24 observed reference-frame timestamps.
7. Export a JSON comparison report bound to audio, exported GLB, source model and reference-video hashes.

## Report contents

- Source audio SHA-256.
- Exported GLB SHA-256.
- Original model Git Blob SHA-1.
- Reference video SHA-256 and duration.
- Audio duration, manual offset, clock-correction tolerance and last measured video clock drift.
- Human-selected frame timestamps in milliseconds.
- Optional DH-82 playback-clock summary.
- Explicit uploaded=false and persisted=false declarations.

## Guardrails

- Video is muted; the source audio element remains the audio clock.
- All media stays in the browser. No upload, persistence, backend, Supabase or remote video processing.
- Reference video capped at 100 MB; local audio and GLB retain DH-81 limits.
- Frame timestamps are reviewer-selected time references, not extracted or uploaded images.
- Clock correction aligns local playback only; it does not prove the original recording was synchronized.
- The report is evidence for human comparison, not an automatic natural-lip-sync approval.
- iPhone Safari, real singing samples and perceptual quality remain REQUIRES TEST.
