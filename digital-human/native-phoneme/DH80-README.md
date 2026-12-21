# DH-80 — DH-79 export import and DH-78/DH-77 validation bridge

## Purpose
Adds a pure Node.js adapter for the local-browser JSON envelope emitted by DH-79. It validates the envelope, validates every event through DH-78, groups events by pair ID, and emits resolved binary-consensus pair records in the DH-77 pair shape; a separate calibration/holdout split is still required.

## Safety and data integrity
- Validates schema identifier, UTC export timestamp, event array, each DH-78 event, and globally unique review IDs.
- Groups by pair ID before consensus; DH-78 intentionally accepts one pair at a time.
- Rejects conflicting audio asset IDs, SHA-256 values, feature-contract IDs, or source-group provenance within a pair.
- Canonicalizes source-group ordering so equivalent group sets are compared consistently.
- Preserves disagreement, single-review, and UNCERTAIN pairs as unresolved; never coerces them into binary labels.
- Accepts DH-76 distances only as an explicit separate input array. It never derives a distance from filenames, hashes, or labels.
- Resolved pairs without a supplied distance remain pending and are not emitted as DH-77 calibration records.
- Rejects duplicate/unrelated distance records and invalid numeric distances.

## DH-78 timestamp correction
The inherited DH-78 UTC timestamp regular expression contained doubled escapes and therefore matched literal backslash sequences rather than ordinary digits. This branch corrects the expression so valid ISO UTC timestamps from DH-79 can pass validation.

## Input / output
Call `importDh79ReviewEnvelope(envelope, { distances })`. `distances` is optional and must contain records shaped as `{ pairId, distance }`, where each distance was independently produced by a validated DH-76 comparison under the matching feature contract.

Output includes:
- `dh77LabelledPairs`: resolved consensus plus supplied distance only.
- `pendingDistance`: resolved consensus awaiting a validated distance.
- `unresolvedPairs`: disagreement, insufficient independent reviews, or uncertain labels.

## Limitations
DH-79 reviewer IDs remain self-declared and unauthenticated. This adapter does not establish real-world identity, consent, source ownership, or the truth of human labels. It is not a browser upload path, database, durable audit log, or deployed feature.

## Verification
Nine Node tests are authored for envelope validation, grouping, consensus, unresolved preservation, evidence consistency, and distance handling. Exact-branch Node execution is NOT VERIFIED. Real audio, Safari/iOS, and end-to-end corpus calibration remain REQUIRES TEST. No merge, deployment, Supabase change, paid service, or workflow modification is included.
