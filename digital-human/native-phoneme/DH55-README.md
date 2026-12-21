# DH-55 — Manual Alignment Review Ledger

## Purpose
DH-55 records explicit human-approved corrections to DH-47 phone boundaries. It preserves the original segments and produces a corrected view plus an audit record.

## API
`applyDH55ManualAlignmentReview(alignment, review)`

Each correction requires a segment index, new start/end times, a reason and the explicit `ACCEPT` decision. The review batch is bound to the same source audio SHA-256 as the alignment.

## Safety and integrity
- Duplicate segment corrections are rejected.
- Reviewed segments must remain chronological and non-overlapping.
- Original segments and original timestamps remain in the output.
- No correction is silently applied; each is attributable to a review batch and reason.
- DH55 does not infer rights or consent from a hash.
- No model training is triggered; output says `NOT_TRAINED`.

## Validation
`node --test digital-human/native-phoneme/dh55-manual-alignment-review.test.mjs`

Synthetic tests are authored. Their execution is NOT VERIFIED until run in a supported Node environment.
