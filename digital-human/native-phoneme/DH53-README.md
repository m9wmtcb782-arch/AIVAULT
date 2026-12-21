# DH-53 — Singing alignment bridge

## Purpose
DH-53 joins three existing outputs without inventing timestamps:
- DH-46 human-reviewed lyric, syllable, and phone timeline.
- DH-51 melody-relative F0 analysis.
- DH-52 review-required singing-contour candidates.

It preserves lexical tone as a separate human-reviewed annotation and keeps melody-relative pitch, contour descriptors, and caller-supplied note events in separate fields.

## API
`buildSingingAlignmentBridge({ lyricTimeline, melodyAnalysis, contourAnalysis, noteEvents })`

The result includes `dh20Input`, shaped as:
- `durationSeconds`
- `sourceAudioSha256`
- `phonemes[]` with `symbol`, `start`, `end`, and optional `confidence`

This structure is compatible with the input contract of DH-20 `phonemesToVisemeTracks`. DH-53 does not import DH-20 or render a face; the consumer can pass `result.dh20Input` to that function after integration validation.

## Integrity gates
- Same source-audio SHA-256 when supplied by upstream artifacts.
- Identical syllable ID sets across DH-46, DH-51, and DH-52.
- DH-51 frame timestamps within the lyric timeline duration.
- DH-52 syllable intervals must match DH-46 boundaries when present.
- Caller note events must remain inside their owning syllable and be ordered.
- Phone intervals and symbols are retained from DH-46, not regenerated.

## Limitations
- No ASR, G2P, forced alignment, automatic note transcription, model training, model inference, or timestamp correction.
- DH-51 and DH-52 remain advisory; pitch tracking can be wrong.
- DH-46 must already contain valid human-reviewed or otherwise validated timestamps.
- DH-20 compatibility is structural; actual animation rendering and iPhone/browser integration remain REQUIRES TEST.
- Synthetic tests are authored but local execution is NOT VERIFIED.
