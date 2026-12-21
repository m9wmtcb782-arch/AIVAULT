# DH-49 — Syllable and observed-pitch timeline

## Purpose
DH-49 groups DH-48 phone segments into syllables using an explicit pronunciation plan and measures acoustic F0 evidence within each syllable.

## Inputs
- DH-48 phone sequence.
- DH-42 frame timeline containing centerMs, voiced, f0Hz and f0Confidence.
- Explicit syllable plan: syllableId, text, lexical tone (1–5), ordered phone labels, and optional nucleusPhones.

## Outputs
- Syllable boundaries and per-phone timing.
- Lexical tone copied from the pronunciation plan, never inferred from F0.
- Observed pitch median/range, relative semitone contour points, and coarse rising/falling/level/complex acoustic trend.
- Nucleus duration and sustained-vowel review flag.
- Pause segments, unassigned phones, source audio hash, and review status.

## Important distinction
Lexical Mandarin tone and sung/measured F0 are different concepts. DH-49 reports both separately. It does not classify lexical tones, infer lyric correctness, or model vibrato.

## Limitations
- F0 comes from DH-42 autocorrelation and may contain octave errors or accompaniment interference.
- No singing-specific pitch tracker, vibrato model, beat alignment, or musical-note transcription.
- A caller must supply the syllable/phone plan; this module does not perform G2P or ASR.
- Real human speech/singing recordings and iPhone Safari remain NOT VERIFIED.
