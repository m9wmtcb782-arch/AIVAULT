# DH-76 — Audio duration and source-timeline integrity

DH-76 extends the DH-75 local audio-clock workbench with an independent check: decoded audio duration must agree with the duration recorded in the DH-73 reviewed facial animation.

## Validation
- Audio SHA-256 must match DH-73 `sourceAudioSha256`.
- Browser-decoded `HTMLAudioElement.duration` must be finite and within 100 ms of DH-73 `durationMs`.
- The check runs after `loadedmetadata`, before the audio hash is marked accepted or playback is enabled.
- If metadata cannot be decoded or duration differs, the selected audio is paused, its source removed, its object URL revoked, and it remains unloaded.
- A synthetic regression fixture deliberately has a matching SHA-256 but a 1,200 ms DH-73 duration against a 1,000 ms WAV. It must be rejected and cleared.

## Why both checks matter
SHA-256 proves byte identity with the audio source declared by the timeline. Duration comparison independently catches inconsistent timeline metadata or incorrect source/timeline pairing. Neither check proves perceptual accuracy of the reviewed phoneme boundaries.

## Scope
- Browser-local processing only; no upload, persistence, backend, Supabase or paid APIs.
- Stacked on DH-75 PR #420; do not merge before DH-75.
- Uses the existing isolated DH-75 test-only workflow, expanded with the DH-76 browser regression.
- iPhone Safari, real singing, long-session A/V drift and perceptual lip-sync remain REQUIRES TEST.
