# DH-37 — AIVAULT Native Mandarin Phoneme Core

Status: implementation scaffold; deterministic rules only. Not a trained AI model.

## Purpose
Establish an AIVAULT-owned, dependency-free Mandarin pronunciation frontend without importing third-party model weights or runtime packages.

## Current capability
- Parses supported Pinyin syllables with tone numbers 1–5 and common tone marks.
- Separates initials and finals into a stable internal phoneme representation.
- Accepts a caller-owned Hanzi-to-Pinyin lexicon.
- Marks missing/invalid pronunciations for review rather than guessing.
- Preserves punctuation as pause markers.
- Reports `modelInference: false` so callers cannot mistake rule-based parsing for neural inference.

## Explicit limitations
- No trained weights, acoustic recognition, audio decoding, singing alignment, or duration prediction.
- Lexicon coverage is entirely caller-supplied; polyphonic character disambiguation is not implemented.
- The parser is a first-pass inventory frontend, not a complete validated Mandarin phonology implementation.
- Browser and iPhone Safari behavior has not been tested.

## Local test
```sh
node --test digital-human/native-phoneme/dh37-native-phoneme-core.test.mjs
```

## Next milestones
1. Expand and validate the AIVAULT-owned pronunciation lexicon.
2. Add contextual polyphone resolution with reviewable provenance.
3. Define a versioned phone-label and tone-feature schema.
4. Build a corpus format and annotation tools for original/licensed training material.
5. Train and evaluate AIVAULT-owned acoustic/phoneme models only after data rights and evaluation criteria are established.
