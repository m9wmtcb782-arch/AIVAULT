# DH-76 — CPU CTC prefix beam decoder

## Purpose

Implements a dependency-free CTC prefix beam-search decoder for frame-wise phone posteriors. It collapses repeated labels according to CTC blank semantics and preserves alternative prefixes within a bounded beam.

## Input contract

- Posterior rows contain `labels.length + 1` classes, including the blank class at `blankIndex`.
- Rows must be finite, within [0,1], and normalized within 0.02.
- Source-audio and model SHA-256 values are required.
- Beam width is bounded to 1–64; frame count is bounded to 12,000.

## Integration

DH-79's `predictDh79CtcPosteriors` produces the blank-inclusive posterior contract from an integrity-checked DH-78 CTC checkpoint. DH-79's `decodeDh79Ctc(features, loadedCheckpoint, sourceAudioSha256, options)` passes that contract into this DH-76 decoder without allowing callers to override posterior or provenance fields.

There are two distinct downstream paths:

1. **Sequence hypothesis:** DH-79 → DH-76 produces a candidate phone sequence using CTC prefix beam search. Greedy spans are diagnostic approximations only.
2. **Known-sequence timing:** DH-79 → DH-75 removes the blank class and renormalizes the phone scores, then DH-74 aligns a caller-supplied, human-reviewed phone sequence with the DH-83 duration prior. This path does not consume DH-76's beam output.

The two paths share the same checkpoint and phone inventory, but they answer different questions. Beam decoding proposes a sequence; forced alignment assigns timing to a supplied sequence. Do not silently substitute a beam hypothesis for a reviewed lyric/phone transcript.

## Output and limitations

- Best decoded phone sequence from prefix beam search.
- Greedy sequence and approximate greedy spans for diagnostics only.
- Explicit human-review status and `acousticModelVerified: false`.
- No ASR claim, lyric transcription guarantee, calibrated confidence, or forced timestamps.
- DH-78 is a small CPU MLP baseline. Real singing recognition accuracy, accompaniment robustness, and held-out singer generalization remain NOT VERIFIED.
- The DH-79 digest proves payload integrity, not trusted training provenance or model accuracy.

## Verification

Seven Node tests cover CTC repeat/blank behavior, prefix decoding, shape and normalization validation, provenance requirements, and honest verification flags. Exact test execution must be reported separately from test authorship. The DH-413 synthetic integration path does not establish real-corpus accuracy.

No paid API, third-party weights, Supabase/backend, existing roles, deployment workflow, or second-base repository changes.
