# DH-78 — Audio pause/resume clock integrity

DH-78 verifies that pausing audio freezes the facial animation timeline and resuming audio restarts it from the current media time.

## Browser regression
- Load the local synthetic DH-73 GLB and matching WAV fixture.
- Start real browser playback and wait for the media clock to advance.
- Pause and verify the displayed animation time matches the paused media time.
- Wait while paused and verify the animation time remains frozen.
- Resume and verify both media and animation clocks advance together again.
- Run in Chromium and WebKit using the existing isolated DH-75 verification workflow.

## Scope
- Synthetic test audio and synthetic animation only; no real singing or perceptual lip-sync claim.
- No upload, persistence, backend, Supabase, secrets or paid APIs.
- Stacked on DH-77 PR #424, which is stacked on DH-76 PR #423 and DH-75 PR #420.
- iPhone Safari and long-session A/V drift remain REQUIRES TEST.
