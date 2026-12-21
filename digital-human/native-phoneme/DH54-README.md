# DH-54 — CPU sung-note timeline candidates

## Purpose
DH-54 consumes the actual frame schema emitted by DH-42 `analyzeSpectrum` and estimates reviewable pitch-region candidates. It uses observed F0, confidence, voiced flags, and spectral flux; it does not require caller-supplied MIDI note events.

## API
`estimateSungNoteTimeline({ acousticAnalysis, thresholds })`

The `acousticAnalysis` input must have method `CPU_STFT_MEL_AUTOCORRELATION`, `hopMs`, and frames containing `centerMs`, `f0Hz`, `f0Confidence`, `voiced`, and optionally `spectralFlux`.

## Output
- `noteCandidates[]`: pitch-region candidates with start/end, estimated MIDI note, note name, median F0, pitch range, pitch slope, confidence, and frame count.
- `onsetCandidates[]`: spectral-flux peaks marked as possible note onsets or percussive transients.
- All candidates have `status: REVIEW_REQUIRED` and `accepted: false`.

## Method
- Convert F0 to continuous MIDI pitch using configurable A4 tuning.
- Apply a short median filter to reduce frame-level jitter.
- Split voiced regions only after a sustained pitch transition is confirmed.
- Keep unvoiced gaps separate.
- Detect spectral-flux peaks using a median/MAD threshold; these are not confirmed note onsets.

## Limitations
- Heuristic pitch-region segmentation, not a trained note recognizer or polyphonic transcription model.
- DH-42 autocorrelation can follow accompaniment, produce octave errors, or miss F0 during consonants.
- Vibrato and glides can affect segmentation; threshold calibration requires annotated singing.
- Spectral flux can respond to percussion and consonants.
- No source separation, beat/downbeat tracking, melody extraction, lyric alignment, MIDI export, model training/inference, or deployment.
- Seven synthetic Node test cases authored; local execution is NOT VERIFIED. Real singing, browser, and iPhone Safari evaluation remain REQUIRES TEST.
