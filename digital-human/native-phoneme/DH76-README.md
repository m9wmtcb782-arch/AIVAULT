# DH-76 — CPU CTC prefix beam decoder

## Purpose
Implements a dependency-free CTC prefix beam-search decoder for frame-wise phone posterior rows. It collapses repeated labels according to CTC blank semantics and preserves alternative prefixes within a bounded beam.

## Input contract
- Posterior row width is `labels.length + 1`, including one blank class at `blankIndex`.
- Rows must be finite, in [0,1], and normalized within 0.02.
- The model and source-audio SHA-256 values are required.
- Beam width is bounded to 1–64; frame count is bounded to 12,000.

## Output
- Best decoded phone sequence from prefix beam search.
- Greedy sequence and approximate greedy spans for diagnostics only.
- Explicit human-review status and model-unverified marker.

## Important boundary
DH-75's existing DH-48 frame MLP has phone and tone heads, but does not currently expose a CTC blank class or a CTC-trained objective. Therefore DH-76 is not wired to DH-75 and cannot decode its current output directly. A later CTC training PR must define the blank-inclusive inventory, implement a genuine CTC loss/training path, train on consented AIVAULT-owned sequence-labelled recordings, and evaluate speaker-disjoint held-out singing data before connecting this decoder.

The approximate greedy spans are not forced alignment. Use DH-74 only after its supplied phoneme sequence and duration-model contracts have been validated; never treat beam sequence timestamps as precise boundaries.

## Verification
Seven Node tests cover CTC repeat/blank behavior, prefix decoding, shape and normalization validation, provenance requirements, and honest verification flags. Test execution must be reported separately from test authorship. No real CTC checkpoint, training corpus, lyric recognition accuracy, or singing benchmark is claimed.

No paid API, third-party weights, Supabase/backend, existing roles, deployment workflow, or second-base repository changes.
