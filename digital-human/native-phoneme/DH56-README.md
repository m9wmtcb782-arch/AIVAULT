# DH-56 — Singing timeline calibration diagnostics

## Purpose
DH-56 compares human-reviewed DH-46 syllable starts with DH-55 mapped first-note events and nearby DH-54 spectral-flux onset candidates. It reports timing differences for human review.

## API
`diagnoseSingingTimelineCalibration({ lyricTimeline, noteMapping, noteTimeline, onsetToleranceMs, warningOffsetMs })`

## Output
- Per-syllable lyric start/end and first mapped note onset.
- Signed first-note offset in milliseconds.
- Nearest DH-54 acoustic onset candidate within a caller-selected tolerance.
- Diagnostic statuses: `NO_NOTE_CANDIDATE`, `WITHIN_DIAGNOSTIC_THRESHOLD`, `TIMING_REVIEW_REQUIRED`.
- Counts and explicit thresholds.

## Safety
- This module is diagnostic only. It never shifts, clips, replaces, or accepts lyric or note boundaries.
- `proposedCorrectionMs` is always null; accepted correction count is always zero.
- A spectral-flux peak is not proof of a vocal onset; it may be a percussion hit or consonant transient.
- No forced alignment, ASR, G2P, note transcription, model training/inference, or deployment.

## Validation
- Six synthetic Node tests authored; local execution is NOT VERIFIED.
- Real annotated singing, threshold calibration, DH-53 integration, browser and iPhone Safari testing remain REQUIRES TEST.
