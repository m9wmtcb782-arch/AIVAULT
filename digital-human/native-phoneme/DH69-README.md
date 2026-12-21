# DH-69 — Lyric-to-phoneme timing mapper

DH-69 connects a fully resolved DH-68 Mandarin lyric compilation to an existing DH-63 forced-alignment result. It verifies the source audio SHA-256 and exact phoneme sequence, then groups DH-63 intervals into per-character timing envelopes.

No boundaries are synthesized or adjusted. Punctuation remains explicitly unaligned because the current DH-63 aligner has no optional-silence state and forces every frame onto the supplied phone sequence. Recognized-phone comparisons are diagnostics only.

Tests use synthetic alignment records. Real singing timing, silence handling, and browser/iPhone integration remain unverified. All output is a candidate requiring human review.
