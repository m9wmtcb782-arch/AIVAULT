# DH-63 — Constrained singing phoneme alignment

## Purpose
DH-63 adds a CPU-side monotonic, duration-constrained Viterbi aligner. It maps a supplied phoneme sequence onto per-frame phoneme posterior probabilities and a DH-51-compatible duration model. It returns a timestamped alignment candidate, not an approved production timeline.

## Inputs
- A phoneme sequence in singing order. Each entry may carry a syllable ID, lyric text, and tone.
- Per-frame posterior probability rows in the exact order of the phone inventory.
- A matching DH-51 log-normal duration model.
- The SHA-256 of the source audio and the feature hop size.

## Outputs
- Contiguous, monotonic phoneme segments with frame and millisecond boundaries.
- Mean frame-posterior evidence and whether each duration prior was observed or used an unseen-phone fallback.
- Explicit `candidate_requires_human_review` status and warnings for unseen duration evidence or duration-cap hits.

## Important integration boundary
This PR is based on the DH-62 branch. It deliberately uses the DH-51 model schema as an input contract and does not import DH-51 or DH-48 files, because those training branches are not in the DH-62 ancestry yet. The future integration must merge the DH-48/DH-51 training chain before connecting actual model inference.

The caller must provide acoustic frame posteriors. DH-63 does not:
- decode raw audio or extract log-Mel features;
- recognize or transcribe lyrics;
- perform grapheme-to-phoneme conversion;
- train or bundle an acoustic model;
- infer missing lyrics, optional silence, repeated choruses, or transcript mismatch;
- modify DH-46/DH-55/DH-56 source timelines.

## Limits and safety
- Input caps: 6,000 frames, 240 phonemes, and 120 frames per phoneme segment. The estimated search budget is capped at 30 million phone-frame-duration steps to avoid unbounded CPU work on mobile. Longer songs must be segmented in a separately validated workflow.
- The current monotonic path assigns every input frame to the supplied phoneme sequence. It is not robust to silence, accompaniment, lyric omissions, ad-libs, or incorrect transcripts.
- Every output boundary requires human review before production playback.
- No backend, Supabase, existing roles, paid API, third-party model weights, or GitHub Actions workflow is changed.

## Test status
Six Node tests cover monotonic alignment, repeated phoneme occurrences, unseen duration warnings, contract validation, impossible frame coverage, and the CPU search-budget guard. Tests must be run against this exact branch before claiming they pass. No real singing corpus or audio accuracy is claimed.
