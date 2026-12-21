# DH-79 — Local browser audio-pair review workbench

## Scope
A standalone, dependency-free browser page for manually comparing two local audio files and producing DH-78 review-event JSON. It is intentionally not wired into the production AIVAULT navigation or any backend in this increment.

## Features
- Loads two user-selected audio files through local browser object URLs.
- Computes SHA-256 in-browser and attempts Web Audio decoding for simple waveforms.
- Provides native audio playback and a simultaneous-playback convenience action.
- Captures reviewer-supplied ID, pair ID, feature-contract ID, source-performance group IDs, label, and rationale.
- Appends review events in page memory and exports a DH78_REVIEW_EVENTS_V1 JSON file.
- Applies source-group shape rules for DUPLICATE and NOT_DUPLICATE labels.

## Privacy and security
- No network requests, uploads, remote libraries, or server persistence are implemented.
- File bytes are read locally for hashing and waveform decoding; object URLs remain in the current page.
- Exported JSON includes original file names and reviewer-entered metadata. Reviewers must inspect exports before sharing.
- Reviewer IDs are self-declared and are not authenticated. This page cannot establish independent reviewers or prevent a person from entering multiple IDs.
- Page-memory records disappear when the page is closed or refreshed unless exported.
- No durable append-only audit log, role permissions, server-side validation, adjudication queue, or multi-user collaboration exists.

## Integration
Events are intended to be checked by the DH-78 validator before DH-77 calibration. The current UI exports an envelope with `schema`, `exportedAt`, and `events`; an import/validation adapter is still required before direct pipeline ingestion.

## Verification
Manual browser testing, real audio decoding, Safari/iOS testing, accessibility review, and DH-78/DH-77 end-to-end ingestion are NOT VERIFIED. This is a standalone workbench prototype, not a deployed feature.
