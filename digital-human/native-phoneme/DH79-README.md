# DH-79 — Extended audio-clock drift regression

DH-79 adds a 30-second continuous browser playback regression using the existing local synthetic WAV and DH-73 GLB fixtures.

## Browser regression
- Load the local GLB and matching WAV; verify existing provenance and duration checks.
- Loop the one-second synthetic WAV at normal playback speed for 30 seconds.
- Sample the displayed media and animation clocks on animation frames.
- Require more than 500 samples and a maximum displayed clock difference no greater than 50 ms.
- Run in Chromium and WebKit through the existing isolated audio-clock verification workflow.

## Scope and limits
- This is a 30-second synthetic browser regression, not proof of hour-scale drift behavior or real singing lip-sync.
- It verifies that the animation remains driven by the browser media clock through repeated loop boundaries.
- Real audio, perceptual lip-sync, long production sessions and iPhone Safari remain NOT VERIFIED / REQUIRES TEST.
- No product playback behavior, backend, Supabase, secrets, uploads, persistence or paid APIs are changed.
- Stacked on DH-78 PR #428.
