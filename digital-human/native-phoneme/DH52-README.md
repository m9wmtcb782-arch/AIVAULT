# DH-52 — Singing-aware duration adaptation

## Purpose
DH-52 adds a beat-normalized duration adapter for human-reviewed singing performance events. It complements DH-51's generic phone duration prior without pretending that vibrato, breath, or melisma can be inferred from a frame classifier.

## Supported reviewed events
- `sustain`: a phone (normally a vowel) held over a beat-relative duration.
- `melisma`: a phone/syllable extended across multiple musical beats.
- `vibrato`: retained as expression metadata; does not change phone or mouth-shape timing.
- `breath`: retained as a breath interval; does not synthesize audio.

## Training and adaptation
- Training annotations must be approved and include annotator/reviewer provenance, review date, rights declaration, confidence, phone ID, and beat interval where applicable.
- Uses only samples assigned to the DH-48 speaker training partition.
- Learns per-phone beat-normalized duration statistics for sustain and melisma.
- Adapts DH-51 per-phone duration priors only for explicitly annotated phones. Missing annotations leave baseline priors unchanged.

## Limitations
- Requires external human-reviewed event annotations and beat intervals; no automatic music meter or beat detection is claimed.
- Beat-relative duration is a corpus estimate, not a universal singing rule.
- No ASR, lyric recognition, source separation, pitch tracking, note transcription, or real-time lip animation.
- Rights flags are declarations, not independent legal verification.
- Synthetic tests do not establish real singing accuracy.
