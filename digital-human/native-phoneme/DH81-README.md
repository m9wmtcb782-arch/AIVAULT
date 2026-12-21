# DH-81 — append-only independent adjudication

## Purpose
Adds a pure Node.js ledger function for unresolved DH-78 audio-pair reviews. A separate adjudicator records a final binary label without rewriting or deleting the original reviews.

## Rules
- Every original review is validated through DH-78.
- An adjudication is accepted only for an unresolved pair with at least two distinct prior reviewers.
- The adjudicator ID must differ from every original reviewer ID for that pair. IDs are still self-declared; this is not identity authentication.
- Audio asset IDs, both SHA-256 hashes, and feature-contract ID must match the reviewed pair.
- The adjudication timestamp must not precede the latest original review.
- Final labels are binary only. DUPLICATE requires one source group; NOT_DUPLICATE requires two.
- At most one adjudication event per pair is supported in this version. A second adjudication requires a future explicit supersession model; it must not silently overwrite the first.
- The returned ledger preserves all original review event objects and appends the adjudication as a separate immutable record.
- Pairs without an adjudication remain AWAITING_ADJUDICATION. Existing consensus pairs remain CONSENSUS_REACHED and cannot be adjudicated by this module.

## API
`adjudicateDh78ReviewLedger(reviewEvents, adjudications)` returns an immutable `DH81_APPEND_ONLY_REVIEW_LEDGER_V1` result. It performs no file writes, network calls, database writes, or automatic DH-77 export.

## Verification and limitations
Nine Node tests are authored; exact-branch execution is NOT VERIFIED. Reviewer identities are not authenticated, events are not cryptographically signed, and this module does not provide durable storage, access control, UI, or proof of consent/source ownership. Real corpus, browser, Safari/iOS, and end-to-end tests remain REQUIRES TEST. No merge, deployment, Supabase change, paid service, second-base access, or workflow modification.
