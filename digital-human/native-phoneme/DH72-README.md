# DH-72 — Gap-aware singing alignment pipeline

## Purpose
DH-72 wires the DH-71 CPU gap-candidate estimator into the DH-70 gap-aware singing phoneme aligner. It accepts a DH-42 spectrum result and caller-supplied frame-level phone posterior probabilities.

## Pipeline
1. DH-42 spectrum frames are supplied by the caller.
2. DH-71 computes uncalibrated per-frame gap-candidate scores from RMS, spectral flux, centroid and voicing.
3. DH-70 aligns the supplied phone sequence using phone posteriors, DH-51 duration statistics and DH-71 gap scores.
4. Phone and gap intervals remain separate and require human review.

## Critical boundaries
- DH-71 is heuristic, not a trained or calibrated VAD.
- DH-72 does not infer phone posteriors. Caller-supplied phone probabilities are still required.
- No raw audio decoding, ASR, lyric transcription, G2P, or production playback integration.
- No backend, Supabase, paid APIs, external model weights, or Actions workflow changes.

## Verification
Six synthetic Node tests are included. Real audio, trained acoustic model, calibrated VAD evaluation, browser/iPhone and production use remain NOT VERIFIED.
