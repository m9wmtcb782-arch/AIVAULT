# DH-57 — Reviewed performance expression tracks

DH-57 is based on the DH-20 branch, so its import of `digital-human/animation-core.mjs` resolves in this PR's ancestry.

## Actual input contracts
- DH-56 result: `schemaVersion`, `method`, `sourceAudioSha256`, `durationMs`, `phonemes`, `appliedExtensions`, and `blockedExtensions`.
- Optional DH-20 result: `version: aivault-phoneme-viseme-v1`, matching `durationSeconds`, `sourceAudioSha256`, and `visemeTracks`.
- Face cues are a separate, explicit human-reviewed annotation array. DH-56 does not emit breath or vibrato events; DH-57 does not fabricate them.

## Limitations
No emotion inference, audio-derived expression recognition, face mesh deformation, or renderer playback is included. Real audio, browser and iPhone validation remain required.
