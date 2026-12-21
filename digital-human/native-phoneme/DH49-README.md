# DH-49 — Singing-Aware Articulation Assist

DH-49 enriches DH-48 phoneme-to-viseme events with DH-42 acoustic measurements: vowel sustain, voiced-frame ratio, median/range F0, RMS dynamics and a conservative vibrato heuristic. It emits an auxiliary `jawOpen` control curve for a future face rig.

## Inputs
- DH-48 `aivault.dh48.native-viseme-bridge.v1` timeline, phoneme events and source audio SHA-256.
- DH-42 `CPU_STFT_MEL_AUTOCORRELATION` frames, hop/duration metadata and matching source audio SHA-256.

## Outputs
- Per-phone reports with duration, sustain flag, voiced ratio, F0 range and RMS percentiles.
- Heuristic vibrato estimate only when enough confident pitch frames exist; otherwise a null result with reason.
- Auxiliary `jawOpen` curve. This is not a DH-18 viseme channel and requires explicit mapping by a future face rig.

## Verification
Run `node --test digital-human/native-phoneme/dh49-singing-articulation.test.mjs`.
Synthetic tests cover vowel sustain, pitch features, curve bounds, provenance mismatch, frame ordering, duration mismatch and capability labels.

## Limits
- No speech-versus-singing classification or vocal source separation.
- DH-42 pitch tracking can follow accompaniment or harmonics.
- Vibrato detection is heuristic, not a vocal-technique label.
- No real singing corpus evaluated.
- Jaw curve is control metadata, not actual face deformation or rendered playback.
