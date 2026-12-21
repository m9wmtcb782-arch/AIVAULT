# DH-53 — Reviewed note-to-syllable bridge

## Purpose
DH-53 maps human-reviewed musical note events to DH-46 human-reviewed lyric syllables. A syllable may map to multiple notes, allowing explicit melisma representation.

## Outputs
- Reviewed note timeline with MIDI pitch and syllable IDs.
- Per-syllable note mappings, including unmapped and multi-note melisma states.
- Optional vowel-hold extension suggestions when reviewed note spans exceed the supplied vowel interval.
- Every extension suggestion is marked `accepted: false`; source DH-46 boundaries are never mutated.

## Requirements
- A DH-46 timeline with `alignmentStatus: human_reviewed`.
- Human-reviewed note annotations with unique IDs, valid MIDI pitch, syllable references, and reviewer provenance.
- Caller-supplied vowel phone inventory.

## Limitations
- No audio pitch tracking, note transcription, beat detection, lyric recognition, or automatic alignment.
- Does not infer which note belongs to which syllable; this relationship is supplied by reviewed annotations.
- No automatic facial deformation or lip-sync playback.
- Synthetic tests do not establish performance on real songs.
