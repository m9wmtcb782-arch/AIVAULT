# DH-52 — Singing contour event analysis

## Purpose
DH-52 consumes DH-51-style frame output and caller-supplied syllable intervals. It calculates reviewable contour descriptors and emits heuristic candidates for sustain-like, glide-like, vibrato-like, and multi-note-syllable events.

## API
`analyzeSingingContour({ frames, syllables, noteEvents, thresholds })`

- Frames use `timeMs`, `observedF0Hz`, optional `f0Confidence`, and optional `residualCents`.
- Syllable intervals are caller-supplied and ordered.
- Multi-note syllable candidates require caller-supplied note events with MIDI note numbers.
- Thresholds can be overridden by the caller.
- Every candidate has `status: REVIEW_REQUIRED`; every syllable has `accepted: false`.

## Candidate types
- `sustain_like`: long interval with narrow melody-relative residual range.
- `glide_like`: strong linear trend in residual pitch.
- `vibrato_like`: repeated residual direction changes and sufficient range.
- `multi_note_syllable_candidate`: multiple distinct caller-supplied notes inside one syllable.

## Limitations
- These are threshold heuristics, not trained classifiers or ground-truth labels.
- Vibrato-like changes may be accompaniment leakage, octave errors, or tracking artifacts.
- Melisma detection depends on external note events; no note transcription is implemented.
- No lexical-tone prediction, source separation, ASR, forced alignment, model training, or deployment.
- Synthetic tests do not establish singing accuracy. Browser/iPhone integration and real recordings remain REQUIRES TEST.
