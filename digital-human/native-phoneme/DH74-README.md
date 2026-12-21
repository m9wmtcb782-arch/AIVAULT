# DH-74 — Constrained singing phoneme alignment

## Purpose
DH-74 adds a CPU-side monotonic, duration-constrained Viterbi aligner. It maps a supplied phoneme sequence onto per-frame phoneme posterior probabilities and a DH-83 log-normal phone-duration prior. It returns a timestamped alignment candidate, not an approved production timeline.

## Inputs
- A phoneme sequence in singing order. Each entry may carry a syllable ID, lyric text, and tone.
- Per-frame posterior probability rows in the exact order of the phone inventory.
- A matching DH-83 duration model compiled from approved, human-reviewed DH-39 annotation boundaries.
- The SHA-256 of the source audio and the feature hop size.

## Outputs
- Contiguous, monotonic phoneme segments with frame and millisecond boundaries.
- Mean frame-posterior evidence and whether each duration prior was observed.
- Explicit candidate status and warnings for unseen duration evidence or duration-cap hits.

## Limits
- The aligner assigns every supplied frame to the provided phoneme sequence. It does not recognize lyrics, generate phonemes, or recover omitted lyrics, ad-libs, optional silence, or transcript mismatch.
- The search is bounded to 6,000 frames, 240 phonemes, and 30 million estimated phone-frame-duration steps.
- Every output boundary requires human review before production playback.
- No third-party model weights, paid API, backend, Supabase, existing roles, or deployment workflow are used.

## Duration-prior validation
The aligner now verifies that every DH-83 statistic is indexed to the exact phone inventory entry and has at least two observations from at least two speakers. Missing, unseen, under-supported, or misindexed duration priors are rejected; this version does not silently substitute fallback distributions.
