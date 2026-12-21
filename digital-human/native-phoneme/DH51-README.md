# DH-51 — Tone / melody pitch separation

## Purpose
DH-51 compares vocal F0 estimates from DH-42 with an independently supplied melody reference. It reports the pitch residual in cents and groups those residuals by human-reviewed syllable intervals.

## API
`separateToneFromMelody({ acousticFrames, melodyReference, syllables, minF0Confidence })`

- `acousticFrames`: DH-42-like frames with `centerMs`, `f0Hz`, `f0Confidence`, and optional `voiced`.
- `melodyReference`: ordered `{ timeMs, hz }` points from score/MIDI/validated accompaniment tracking or human annotation.
- `syllables`: optional human-reviewed syllable intervals carrying lexical tone labels 1–5.
- Interpolation is performed in log-frequency space; no extrapolation beyond reference coverage.
- Residual is `1200 * log2(observedF0 / melodyReferenceF0)` cents.

## Critical distinction
This module does NOT infer Mandarin lexical tones. The tone label is carried from human annotation. A melody reference is required before residual pitch can be calculated. A reference that already contains the singer's lexical-tone movement can remove part of the signal being studied.

## Limitations
- DH-42 autocorrelation F0 may follow accompaniment or contain octave errors.
- No source separation, score following, automatic melody transcription, lexical-tone classifier, ASR, singing recognition, model training, or deployment.
- Synthetic tests do not establish real singing accuracy.
- Browser/iPhone integration and real recordings remain REQUIRES TEST.
