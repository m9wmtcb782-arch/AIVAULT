# DH-30 — Singing Phoneme Timeline Engine

## Purpose
Create a deterministic score-constrained timing layer for singing digital humans. It maps caller-supplied Mandarin syllable phonemes to caller-supplied monophonic melody note events, preserving note boundaries, MIDI pitch, lyric source offsets and long-vowel/melisma behavior.

## Inputs
- Ordered lyric syllables, each with original Unicode code-point offset and ordered phonemes tagged as consonant or vowel.
- Ordered melody note events with start/end seconds, MIDI pitch 0–127 and explicit lyricUnitIndex.
- Audio duration and optional source audio hash / score identifier.

## Behavior
- A syllable can map to multiple consecutive melody notes.
- A single vowel nucleus is held across every assigned note, emitted as per-note segments to preserve pitch changes.
- Onset consonants are placed in a bounded window at the first note; coda consonants are placed in a bounded window at the final note.
- Gaps between notes remain gaps; the vowel is not fabricated through rests.
- Emits phoneme events, syllable timing, melisma groups and explicit provenance/status.
- Output phoneme events can be adapted to DH-18/DH-20 viseme timeline inputs after review.

## Verification boundary
- This is a timing scheduler over supplied score events, not automatic music transcription, note detection, ASR, source separation or audio forced alignment.
- Lyric-to-note assignment is caller supplied.
- Monophonic melody only; polyphonic accompaniment and overlapping notes are rejected.
- Consonant placement windows are heuristics and require real sung-audio validation.
- Tests are authored but not yet executed in a full repository checkout or CI. No pass is claimed.

## Files
- `digital-human/singing-phoneme-timeline.mjs`
- `tests/digital-human-singing-phoneme-timeline.test.mjs`

## Scope and rollback
CPU JavaScript only. No CUDA, paid APIs, Supabase, secrets, agent-role changes, workflow edits, deployment, or existing UI modifications. Close the DH-30 PR or revert its commits to roll back. This branch is stacked on DH-29 PR #196, which is itself stacked on DH-28 PR #190.
