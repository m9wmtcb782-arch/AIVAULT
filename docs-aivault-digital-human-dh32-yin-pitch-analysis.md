# DH-32 — CPU YIN Fundamental-Frequency Estimator

## Purpose
Add an independent YIN-style fundamental-frequency frontend for decoded mono PCM. This addresses a concrete weakness found in the DH-21 autocorrelation chain: a synthetic 440 Hz pure tone was estimated near 146.8 Hz for most of the segment.

## Algorithm
- Converts normalized mono PCM to an approximately 4 kHz analysis stream using bounded boxcar decimation.
- Computes YIN difference and cumulative-mean-normalized difference values over a bounded lag range.
- Selects the first qualifying local minimum, then applies parabolic lag refinement.
- Emits timestamped pitch/voicing frames and a median pitch summary.
- DH-31 note extraction accepts both DH-21 and DH-32 frame contracts.
- Lyric mapping remains a separate caller-reviewed step; output note candidates retain `lyricUnitIndex: null`.

## CPU and input bounds
- PCM sample rate: 8–48 kHz; max 14.4 million samples.
- Reduced analysis frame: default 512 samples at approximately 4 kHz.
- Default hop: 128 reduced samples (~32 ms).
- Maximum 10,000 frames and default estimated operation budget 400 million.
- Over-budget input is rejected before analysis; caller can split audio into chunks.

## Verification boundary
- Tests cover 220 Hz, 440 Hz, a 220→440 Hz transition, silence, bounds and DH-31 adapter integration.
- These are synthetic sine tests, not real singing or mixed music.
- Mono YIN can still follow accompaniment, harmonics or interfering instruments; no source separation or polyphonic transcription is included.
- Real-song accuracy, Taiwanese Mandarin singing, vibrato, portamento, reverb, accompaniment and iPhone Safari performance remain REQUIRES TEST.
- The original eight DH-32 Node tests passed in an isolated Node.js v22.16.0 workspace using the exact source/test contents and DH-31 adapter from this branch. A subsequent code-review correction now rejects heavily zero-padded short clips and adds a ninth regression test; that correction has **not yet been executed**. This is not a full repository checkout or GitHub Actions CI run.

## Files
- `digital-human/yin-pitch-analysis.mjs`
- `digital-human/melody-note-extraction.mjs` (accepts DH-32 contract)
- `tests/digital-human-yin-pitch-analysis.test.mjs`

## Rollback and scope
Close DH-32 PR or revert its commits on the DH-32 branch. Stacked on DH-31 PR #198, DH-30 #197, DH-29 #196 and DH-28 #190. CPU JavaScript only; no CUDA, paid APIs, Supabase, secrets, roles, workflow changes, deployment or second-base modifications.


## Additional review notes
- The current boxcar decimator is a simple bounded averaging filter, not a high-rejection anti-alias FIR. Strong upper harmonics and accompaniment above the reduced Nyquist frequency can alias into the analysis band. This is a known limitation and must be addressed or benchmarked before real-song claims.
- The current short-frame guard suppresses estimates when fewer than 75% of the configured frame samples are real input. The added ninth regression test is authored but not yet run.
- Source separation is a separate prerequisite for reliable lead-vocal tracking. Public MDX-Net ONNX mirrors list smaller 28 MB model files and MIT redistribution terms with per-model notices; the model graph, exact hash, preprocessing parameters and AIVAULT/iPhone runtime compatibility are not yet verified. A separate HTDemucs ONNX implementation documents a ~169 MB graph and CPU timing on a 32-thread laptop; that is a heavier comparison candidate, not a deployment recommendation.
