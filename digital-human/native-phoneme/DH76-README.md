# DH-76 — Audio duration and source-timeline integrity

DH-76 extends the DH-75 local audio-clock workbench with a second independent provenance check: decoded audio duration must agree with the duration recorded in the DH-73 reviewed facial animation.

## Validation
- The audio file SHA-256 must match DH-73 `sourceAudioSha256`.
- Browser-decoded `HTMLAudioElement.duration` must be finite and within 100 ms of DH-73 `durationMs`.
- The check runs after `loadedmetadata`, before the audio hash is marked accepted or playback is enabled.
- If metadata cannot be decoded or duration differs, the just-selected audio is paused, its source removed, its object URL revoked, and it remains unloaded.
- A synthetic regression fixture deliberately has a matching SHA-256 but a 1,200 ms DH-73 duration against a 1,000 ms WAV. It must be rejected and cleared.

## Why both checks matter
SHA-256 proves byte identity with the audio source declared by the timeline. Duration comparison independently catches inconsistent timeline metadata, bad export metadata, or incorrect source/timeline pairing. Neither check proves that the reviewed phoneme boundaries are perceptually accurate.

## Scope
- Browser-local processing only; no upload, persistence, backend, Supabase or paid APIs.
- Builds on DH-75; this PR is stacked on PR #420 and must not merge ahead of it.
- Existing deploy workflow is unchanged. The existing isolated DH-75 test-only workflow executes the expanded browser suite.
- iPhone Safari, real singing, A/V drift under long playback and perceptual lip-sync remain REQUIRES TEST.
