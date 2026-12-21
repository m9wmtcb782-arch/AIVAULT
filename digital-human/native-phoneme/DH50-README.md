# DH-50 — CPU rhythm-grid and phoneme cue synchronizer

## Purpose
DH-50 aligns DH-49 syllable/phone timestamps with a caller-supplied metrical grid and emits viseme cue events for downstream animation.

## Inputs
- DH-49 syllable timeline.
- Explicit beat grid: BPM, origin time, beats per bar, subdivisions per beat, and audio duration.
- Caller-supplied phone-to-viseme mapping.
- Optional tolerance and source audio SHA-256.

## Behavior
- Generates a deterministic beat/subdivision grid.
- Finds the nearest grid point for each syllable onset.
- Reports onset deviation and review status when outside tolerance.
- Emits phone-level viseme cues using original acoustic start/end times.
- Preserves upstream review states and flags unmapped phones.
- Never moves, stretches, or quantizes original acoustic timestamps.

## Limitations
- BPM and grid origin are supplied by the caller; this is not an audio beat detector.
- No source separation, accompaniment suppression, tempo-change tracking, rubato modeling, or singing-specific viseme model.
- Phone-to-viseme mappings must be supplied and reviewed.
- Real singing and browser/iPhone execution remain NOT VERIFIED.
