# DH-78 — Human audio-pair annotation and adjudication contracts

## Purpose
DH-78 defines a structured, auditable annotation record for DH-76 candidate pairs and an adjudication rule for independent reviewers. It provides the data and validation layer for a future browser workbench.

## Annotation record
Each immutable annotation includes:
- Pair and annotation IDs.
- Reviewer ID.
- One of `SAME_PERFORMANCE`, `DIFFERENT_PERFORMANCE`, or `UNCERTAIN`.
- Required rationale and ISO timestamp.
- Left/right sample IDs, source SHA-256 hashes, and caller-owned asset references.
- DH-76 pair distance and feature-contract identifier.

Exact byte-identical hashes are routed out of this annotation path because DH-76 already reports them separately.

## Adjudication
- Requires at least two distinct reviewer identities.
- Only unanimous decisive labels become `ADJUDICATED`.
- Any disagreement or uncertain label remains `PENDING_ADJUDICATION`.
- The module never guesses a final label or silently resolves reviewer conflict.

## DH-77 export boundary
Only adjudicated pairs can be exported. The caller must separately provide provenance group IDs:
- One source-performance group for a positive/same-performance pair.
- Two distinct source-performance groups for a negative/different-performance pair.

DH-78 does not infer these groups from hashes or annotator opinions. Export records are marked `CALLER_SUPPLIED_REQUIRES_AUDIT` and `DH77_INPUT_CANDIDATE_NOT_YET_VALIDATED`; they must still pass DH-77 validation and split-leakage checks.

## Exact-hash review route
`createDh78ExactHashAnnotation` accepts only identical SHA-256 source hashes, records `candidateKind: EXACT_SOURCE_HASH_MATCH`, and sets distance to zero under the `SHA256_EXACT_V1` contract. These records may be human-reviewed and exported, but must not enter DH-77 DTW threshold calibration.

## Explicit limitations
This commit is a pure JavaScript data-contract and validation layer, not a finished visual workbench:
- No audio player, waveform, blind-review UI, file upload, database persistence, reviewer authentication, or access-control implementation.
- `assetRef` is a caller-provided reference; this module does not fetch or expose audio.
- Reviewer IDs are labels supplied by the caller, not authenticated identities.
- Audit logs, correction/version history, conflict-resolution UI, and durable storage remain future work.
- No audio files, private keys, paid APIs, Supabase schema, or external services are used.

## Verification
Thirteen Node tests are authored and have NOT BEEN RUN against this branch. They cover record validation, independent reviewers, unanimous/disputed outcomes, export gating, provenance requirements, and metadata consistency. Real reviewer workflow, storage, privacy controls, and browser/iPhone playback are NOT VERIFIED.
