# DH-54 — CPU F0-to-note candidate compiler

## Purpose
Converts DH-42 autocorrelation F0 frames into monophonic MIDI note candidates. It is a review assistant, not a polyphonic transcription engine.

## Behavior
- Filters unvoiced and low-confidence frames.
- Quantizes stable F0 values to nearest MIDI semitone.
- Groups adjacent same-pitch frames into candidate note intervals.
- Splits candidates at unvoiced/low-confidence gaps or pitch changes.
- Carries confidence, cents deviation, frame count, and source audio hash when supplied.
- Marks every note candidate `accepted: false` and flags octave-error review.

## Limitations
- Autocorrelation may track accompaniment or return octave errors.
- No source separation, chord detection, music transcription, beat/downbeat detection, or singing-vs-instrument classification.
- Frame-derived boundaries are approximate and require human review.
- Synthetic tests do not establish real-song accuracy.
- No upload, backend, Supabase, paid API, or third-party model dependency.
