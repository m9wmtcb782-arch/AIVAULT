# AI LAWYER — Bot 02 data-contract foundation

This branch adds a pure, dependency-free contract module. It does not connect to Supabase,
ingest real legal content, make network requests, or change any existing AIVAULT feature.

## Three data layers

- `FIXED_LEGAL_KNOWLEDGE`: authoritative legal sources and immutable historical versions.
- `LIVE_RESEARCH`: time-stamped search results; these are snapshots, not replacements for the fixed corpus.
- `CASE_MEMORY`: case-scoped facts, evidence metadata, interview notes, and analysis references. Raw case content must never be committed to this repository.

## Required provenance

Every fixed/live source record requires source identity, jurisdiction, document type, title,
source URL, retrieval timestamp, version label, effective-from date, license state,
verification state, and SHA-256 content hash. Publication date and effective-to date are
preserved when known. Unknown values must remain explicitly unknown; do not infer them.

## Historical legal versions

Effective intervals are half-open: `[effective_from, effective_to)`. A new version is appended
under a new `record_id`; existing rows are never overwritten. Duplicate identical content is
idempotent. A changed hash under an existing version identity blocks ingestion for review.
Historical case analysis must resolve the version effective on the legally relevant date;
ambiguous version matches stop automated selection.

## Case isolation

`assertCaseMemoryScope` rejects mixed-case result sets. This is a defensive data-contract
check only. It does not replace Supabase RLS, case-membership authorization, or API-level
authorization. Those must be implemented and tested before any real client data is stored.

## Verification boundary

The tests use synthetic metadata and example.invalid URLs only. Passing tests proves contract
behavior, not that any law or judgment has been collected, licensed, verified, or legally
interpreted. No Supabase schema changes or deployments are included in this branch.
