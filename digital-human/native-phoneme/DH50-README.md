# DH-50 — AIVAULT Native CPU Stereo-Field Decomposition

## Purpose
DH-50 implements a deterministic Mid/Side decomposition for stereo PCM, providing a transparent foundation for later source-separation work.

For left/right channels:
- Mid = (Left + Right) / 2
- Side = (Left - Right) / 2
- Left = Mid + Side
- Right = Mid - Side

## API
`decomposeDH50Stereo(left, right, { sampleRate, sourceAudioSha256, frameMs?, hopMs? })`
returns centerMid, sideDifference, per-frame spatial/energy diagnostics and provenance.

`reconstructDH50Stereo(centerMid, sideDifference)` reconstructs the original left/right signals.

## Important boundary
This is NOT vocal isolation. Center-panned instruments and other sources remain in Mid; Side contains stereo differences, not a guaranteed instrumental stem. Mono input has no spatial information and cannot be separated by this method.

No NMF, HPSS, neural source separation, ASR or trained model is implemented in DH-50. Future stages must use rights-cleared real mixtures and objective reconstruction/leakage metrics.

## Resource limits
- CPU-only JavaScript.
- Sample rate 8–192 kHz.
- Maximum duration 300 seconds per call.
- Caller supplies SHA-256 for the exact source audio.

## Test
`node --test digital-human/native-phoneme/dh50-native-stereo-field.test.mjs`
