# DH-77 — Continuous audio-clock playback verification

DH-77 adds a browser regression proving that the facial morph timeline advances while the HTML audio element is actually playing, rather than only changing after a manual seek.

## Test behavior
- Loads the DH-73 synthetic animation fixture and matching local WAV fixture.
- Starts real browser audio playback at normal playback rate (muted only to satisfy browser autoplay policy).
- Waits for the media clock to advance by at least 250 ms.
- Verifies that the displayed audio time and AnimationMixer timeline time remain within 50 ms.
- Verifies that morph weights have advanced from the initial frame.
- Runs in Chromium and WebKit through the existing isolated DH-75 verification workflow.

## Scope and limitations
- The audio and animation are synthetic test fixtures; this proves playback-clock plumbing, not human singing recognition or perceptual lip-sync accuracy.
- Muting is a browser-test technique; production playback remains controlled by the user through the audio element.
- No upload, persistence, backend, Supabase, secrets or paid APIs.
- Stacked on DH-76 PR #423, which is stacked on DH-75 PR #420. Do not merge out of order.
- iPhone Safari, real singing, long-session A/V drift and perceptual lip-sync remain REQUIRES TEST.
