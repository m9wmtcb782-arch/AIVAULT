# DH-48 — CPU frame-to-phone sequence decoder

## Purpose
DH-48 converts DH-46 frame-level phone predictions into ordered, timestamped phone and pause segments. It does not retrain DH-46 or claim improved recognition accuracy.

## Inputs
- Output from inferDH46() using schema aivault.dh46.acoustic-inference.v1.
- Matching DH-42 acoustic timeline with centerMs, hopMs, and durationMs.
- Optional source audio SHA-256, model SHA-256, confidence threshold, short-segment review threshold, and pause-label vocabulary.

## Behavior
- Collapses adjacent identical frame labels into phone segments.
- Preserves repeated phones separated by another phone or pause.
- Emits pause segments for configured labels (default: sil, sp, pause, <sil>, <pause>).
- Derives interval boundaries from observed frame centers plus/minus half a hop, clipped to known audio duration.
- Splits discontinuous frame timelines and leaves missing intervals unfilled.
- Retains low-confidence and very short segments with REQUIRES_REVIEW status; never silently deletes them or forces a label.
- Carries source-audio and optional model hashes for provenance.

## Verification
Unit tests cover run collapse, repeated phones, pauses, low confidence, short spikes, timeline gaps, duration clipping, hash validation, frame mismatch, and empty input.

## Limitations
- No Viterbi/CTC language model, coarticulation model, syllable prosody, or singing-specific duration model yet.
- No smoothing is applied; this avoids silently erasing repeated notes or brief phonetic events.
- DH-46 confidence is uncalibrated.
- Real speech and singing recordings, browser/iPhone execution, and end-to-end lip-sync remain NOT VERIFIED.
