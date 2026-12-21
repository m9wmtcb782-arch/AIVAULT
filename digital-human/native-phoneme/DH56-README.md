# DH-56 — Human-approved singing vowel sustain timing

## Purpose
Applies human-approved DH-55 vowel-hold suggestions to a derived phoneme timeline that can be consumed by the existing phoneme-to-viseme mapping layer.

## Controls
- No approval means no timing change.
- Approval must match the exact suggested end time and carry reviewer/date metadata.
- The extension is blocked if it overlaps a later phoneme in the same syllable.
- Source DH-55 timeline is never mutated; the result is a derived copy.
- Only the configured vowel phone is extended; consonant boundaries are not changed.

## Limitations
- Does not infer phoneme boundaries from audio.
- Does not render a face or deform a mesh.
- Review provenance is recorded as supplied and is not independently authenticated.
- Synthetic tests do not establish real-song quality.
