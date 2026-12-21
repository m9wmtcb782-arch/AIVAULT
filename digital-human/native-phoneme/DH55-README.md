# DH-55 — Note candidate to lyric syllable mapper

## Purpose
DH-55 maps DH-54 CPU pitch-region candidates onto DH-46 lyric syllable intervals so the resulting note events can be reviewed and then supplied to DH-53.

## API
`mapNoteCandidatesToSyllables({ lyricTimeline, noteTimeline, minOverlapRatio })`

## Assignment rule
A note candidate is exported only if its complete time interval is contained in exactly one syllable interval and meets the configured overlap ratio. The mapper never clips note boundaries or moves events across syllable boundaries.

Candidates that cross syllable boundaries, lie outside the lyric interval, or are not fully contained are returned for manual review and omitted from `noteEventsForDh53`.

## Output
- `noteEventsForDh53[]`: compatible caller-supplied note event records for DH-53, all still requiring review.
- `assignments[]`: per-candidate assignment or manual-review reason.
- No candidate is automatically accepted.

## Limitations
- DH-54 estimates may be inaccurate due to accompaniment, octave errors, vibrato, and transient detection.
- DH-46 syllable timing must already exist and be validated.
- No forced alignment, ASR, G2P, automatic boundary correction, model training, or inference.
- Six synthetic Node tests authored; local execution is NOT VERIFIED. Real singing and browser/iPhone integration remain REQUIRES TEST.
