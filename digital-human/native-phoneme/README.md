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


## DH-45 to DH-51 — Acoustic training pipeline

- DH-45: deterministic 46D CPU acoustic descriptors and frame-level baseline evaluation.
- DH-46: native JavaScript CPU bidirectional-GRU inference runtime.
- DH-47: speaker-disjoint CPU training baseline; in-memory weights only.
- DH-48: SHA-256 checkpoint envelope; checksum is not a signature or quality certification.
- DH-49: local PCM to acoustic feature extraction and GRU training bridge.
- DH-50: browser-local File/Blob ingestion; original file bytes are SHA-256 verified before Web Audio decoding.
- DH-51: [Local native training workbench](./dh51-training-workbench.html) for manifest/audio selection, training, metric review, and optional checkpoint download.

All stages remain research-grade. Synthetic CI tests do not establish real-singing accuracy, generalization, iPhone Safari compatibility, or production lip-sync quality. Real, consented, manually reviewed corpora are required for those claims.
