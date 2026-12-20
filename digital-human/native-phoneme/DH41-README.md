# DH-41 — CPU Acoustic Boundary Analysis

Status: signal-analysis helper for human annotation review. Not an ASR or phoneme model.

## Features
- Frame-level RMS energy, peak amplitude, and zero-crossing rate.
- Local RMS-transition boundary suggestions around existing human-labelled intervals.
- Annotation overlap reporting.
- Suggestions are always marked `accepted: false`; a human must review them.

## Limitations
- Energy changes are not equivalent to phoneme boundaries. Fricatives, voiced consonants, breath, reverberation, music accompaniment, and singing melisma can mislead this heuristic.
- No phoneme classification, lyric recognition, forced alignment, pitch tracking, source separation, or neural inference.
- The helper consumes mono Float32Array/Float64Array PCM supplied by the caller. It does not decode audio files.
- Do not use heuristic confidence as calibrated model confidence or training labels.

## Test
```sh
node --test digital-human/native-phoneme/dh41-acoustic-boundary-analysis.test.mjs
```
