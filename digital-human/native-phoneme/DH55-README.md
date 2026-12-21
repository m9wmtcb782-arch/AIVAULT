# DH-55 — Three-layer lyric/phoneme/music-note synchronization

## Purpose
Joins the human-reviewed DH-46 lyric/phoneme timeline and DH-53 note-to-syllable bridge into one three-layer timeline.

## Layers
- Syllable layer: Hanzi, Pinyin, tone, interval, mapped note IDs.
- Phoneme layer: phone symbols and reviewed boundaries; note IDs attach to the final configured vowel phone.
- Music-note layer: MIDI note, interval, syllable association, and reviewed status inherited from DH-53.

## Safety and correctness
- Source audio SHA256 must match between DH-46 and DH-53.
- Note intervals must remain inside their assigned syllable and cannot overlap in the monophonic timeline.
- Unmapped syllables remain unmapped; no alignment is invented.
- Vowel extensions are suggestions only and do not modify source boundaries.

## Limitations
- No raw-audio alignment, ASR, G2P, note transcription, polyphonic transcription, or model inference.
- Requires human-reviewed DH-46 and DH-53 inputs.
- Synthetic tests do not establish real-song performance.
