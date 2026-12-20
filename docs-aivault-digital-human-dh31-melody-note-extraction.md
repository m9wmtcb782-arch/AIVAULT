# DH-31 — CPU Pitch Contour and Melody Note Candidate Extraction

## Purpose
Convert DH-21's framewise autocorrelation pitch analysis into a bounded, monophonic sequence of candidate melody notes. This is the first audio-derived note proposal layer for the DH-30 singing timeline.

## Inputs and outputs
- Input: `aivault-pcm-analysis-v1` from DH-21, generated from caller-supplied decoded mono PCM.
- Output: ordered note candidates with start/end seconds, nearest MIDI pitch, estimated MIDI value, confidence, frame count and explicit `lyricUnitIndex: null`.
- `assignLyricUnitsToMelodyNotes` attaches a caller-supplied monotonic lyric-unit mapping and returns a DH-30-compatible note-event shape.

## Processing
- Applies bounded median smoothing to reduce isolated pitch spikes/vibrato fluctuations.
- Filters low-energy and low-voicing frames.
- Bridges only short unvoiced gaps when adjacent pitch estimates agree.
- Splits note candidates when smoothed pitch changes beyond a configurable semitone threshold.
- Drops candidates shorter than a configurable minimum duration.
- CPU JavaScript only; at most 100,000 analysis frames and 20,000 output note candidates.

## Important verification boundary
DH-21 uses autocorrelation on a mono mix. It may follow a harmonic, bass line or accompaniment instrument instead of the lead vocal. DH-31 does not perform vocal/accompaniment source separation, polyphonic transcription, beat tracking, score reading, lyric recognition or automatic lyric-to-note alignment. Same-pitch repeated-note rearticulation may be merged. Vibrato and portamento are simplified by median smoothing.

Therefore these are **pitch-derived note candidates**, not verified sung notes. A human or a later alignment model must review the melody and explicitly map lyrics before DH-30 can use the notes.

## Tests
The ten Node built-in tests were executed in an isolated Node.js v22.16.0 workspace using the exact DH-31 source and test contents from this branch: **10/10 passed** after correcting the median-smoothing default and the low-confidence-gap test. This is not a full repository checkout or GitHub Actions CI run. Real music, singing, accompaniment-heavy tracks, iPhone Safari and performance remain REQUIRES TEST.

## Files
- `digital-human/melody-note-extraction.mjs`
- `tests/digital-human-melody-note-extraction.test.mjs`

## Rollback and scope
Close the DH-31 PR or revert its commits on the DH-31 branch. This PR is stacked on DH-30 PR #197, DH-29 PR #196 and DH-28 PR #190. No main merge or deployment is included. No Supabase, secrets, agent roles, GitHub Actions workflow, paid APIs, CUDA or second-base changes.


## Additional integration finding (2026-12-20)
A synthetic end-to-end check generated a mono 16 kHz signal that changed from a 220 Hz sine to a 440 Hz sine, passed it through the existing DH-21 `analyzePcmAudio`, then into DH-31. DH-21 reported approximately 219.2 Hz for the first section but approximately 146.8 Hz for most of the second section (near the transition it briefly returned 444.4 Hz). This demonstrates a subharmonic / octave-selection failure in the existing DH-21 global-maximum autocorrelation estimator. Therefore DH-31's 10/10 isolated unit tests validate only its note grouping and mapping logic; they do **not** validate the upstream pitch estimator or real-audio chain. A separate YIN-style pitch frontend is required before treating extracted note candidates as musically reliable.
