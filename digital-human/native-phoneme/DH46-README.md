# DH-46 — Human-reviewed lyric and syllable timeline

- Accepts explicit one-grapheme lyric units, caller-confirmed Pinyin/tone, and individually timed phone intervals.
- Produces a phoneme timeline shaped for the DH-20 `phonemesToVisemeTracks` input.
- Uses DH-45 beat/onset events only as nearby context hints; it never snaps or invents syllable/phone boundaries.
- Missing Pinyin, tone, or phone intervals are rejected rather than guessed.
- This is an annotation/alignment data layer, not ASR, G2P, singing recognition, forced alignment, or trained model inference.
- No audio upload, backend, Supabase, paid API, third-party model weights, or role changes.
- Browser/iPhone integration and end-to-end DH-20 playback remain REQUIRES TEST.
