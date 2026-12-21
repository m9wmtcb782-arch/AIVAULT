# DH-56 — Syllable/note timing audit

## Purpose
DH-56 audits the timing relationship among:
- DH-46 human-reviewed syllable and phoneme intervals.
- DH-54 CPU-derived pitch-region and spectral-flux onset candidates.
- DH-55 note-to-syllable assignments.

It produces diagnostics for human review. It does not shift, clip, repair, or accept any timestamp.

## API
`auditSyllableNoteTiming({ lyricTimeline, noteTimeline, noteMapping, thresholds })`

## Per-syllable diagnostics
- Note and phone temporal coverage ratios.
- First-note start offset from the syllable start.
- Last-note release offset from the syllable end.
- Internal gaps between note candidates.
- Which phone symbols overlap each note interval.
- Nearest spectral-flux onset hint within a configurable tolerance.
- Review flags for missing note candidates, multi-note syllables, late starts, early releases, large gaps, and note/phone non-overlap.

## Validation
The module verifies DH-55 assignment indexes are unique and cover every DH-54 note candidate, checks exported events against their original DH-54 candidate, and validates syllable, phone, and onset intervals.

## Limitations
- A nearby spectral-flux peak is not proof of a sung onset; it may be a consonant, percussion, or accompaniment.
- Phone overlap is temporal only, not a phonetic correctness score.
- DH-54 F0 can follow accompaniment or octave-error.
- No automatic alignment, boundary correction, source separation, ASR, note transcription, model training/inference, or deployment.
- Seven synthetic Node tests authored; local execution is NOT VERIFIED. Real annotated singing and browser/iPhone evaluation remain REQUIRES TEST.
