# DH-80 — Independent human adjudicator

## Purpose
Adds an explicit third-party adjudicator decision for DH-78 pairs whose two independent reviewers disagree or submit an uncertain label.

## Contract
- Accepts only a DH-78 `PENDING_ADJUDICATION` result.
- Requires the original annotation records to match the adjudication's annotation IDs and count.
- Requires at least two distinct original reviewers.
- Requires a third adjudicator identity that is distinct from every original reviewer.
- Requires a decisive final label (`SAME_PERFORMANCE` or `DIFFERENT_PERFORMANCE`), a rationale, and a valid timestamp.
- Preserves original reviewer labels, reviewer IDs, annotation IDs, and the adjudicator's separate decision.
- Produces a DH-78-compatible export gate only after the explicit human adjudicator decision.

## Boundaries
- The module records a supplied human decision; it does not authenticate the adjudicator or verify the factual truth of the rationale.
- It does not silently choose the majority label and does not overwrite the original annotations.
- Source-performance groups remain caller-supplied and must pass DH-78/DH-77 validation.
- This is not a durable legal audit trail or a multi-user workflow.

## Verification
- Seven Node tests authored, NOT RUN.
- Real adjudicator usability and browser/iPhone behavior NOT VERIFIED.
- No Supabase, RLS, paid service, GitHub Actions workflow, or second-base repository changes.
