# DH-82 — Integrity-linked audio review archive

## Purpose
DH-82 packages DH-78 original human review events, DH-81 adjudications, DH-80 import status, and separately supplied DH-76 distances into one portable JSON-compatible archive. It provides a SHA-256 hash chain over source records and a verifier for exported packages.

## API
- `createDh82AuditArchive({ reviewEvents, adjudications, distances, exportedAt })`
- `verifyDh82AuditArchive(archive, { expectedRootHash })`

Each review, adjudication, and supplied DH-76 distance is retained as a source record. Record order is deterministic: reviews in caller-provided order, followed by adjudications, then distance records in caller-provided order. Each record binds sequence, type, previous hash, and payload. The root hash is the last record hash (or the genesis hash for an empty chain; current creation requires at least one review).

## DH-77 output
- DH-78 consensus pairs are exported only when a validated distance is supplied.
- DH-81 adjudications are always preserved in the ledger; they enter the DH-77 labelled-pair export only when a validated distance is supplied. Otherwise they remain explicitly pending distance.
- unresolved pairs remain unresolved; no distance is inferred.
- no model training, threshold calibration, or automatic corpus mutation occurs.

## Integrity and limitations
The verifier checks sequence, chain links, record hashes, root hash, and derived ledger/export consistency. Preserve the expected root hash separately (for example, in a separately controlled record) to detect replacement of the entire archive.

A hash chain is **not** a digital signature, authenticated timestamp, identity proof, consent proof, or tamper-proof database. DH-79 reviewer IDs remain self-declared. DH-82 is a local pure Node.js data utility, not durable storage, access control, or a multi-user audit service. No real corpus, browser, Safari/iOS, or production integration is validated here.

## Verification status
Ten Node tests are authored. Execution against this exact branch is **NOT VERIFIED**. Real-data validation and downstream DH-77 integration remain **REQUIRES TEST**.
