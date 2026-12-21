# DH-83 — Portable archive transfer

## Purpose
DH-83 adds deterministic JSON export/import for DH-82. It validates format version, payload SHA-256, DH-82 record chain, derived ledger/export consistency, and an optional independently preserved root hash.

## API
- `exportDh83PortableArchive(archive)` returns a deterministic JSON string.
- `importDh83PortableArchive(serialized, { expectedRootHash, maxBytes })` returns a verified read-only, deeply frozen import.
- `classifyDh83Import(existingArchive, incomingArchive)` detects identical archives and classifies divergent archives without mutation.

## Safety properties
- Default import size limit is 25 MiB; callers may set a smaller or larger positive safe integer.
- Unsupported versions, malformed JSON, payload digest mismatches, invalid DH-82 archives, and trusted-root mismatches are rejected.
- Re-importing the same root is an idempotent no-op classification.
- Different roots are never automatically merged. Divergence is marked for review; a strict verified record prefix is only a candidate for explicit reconciliation.
- Import does not write to disk, database, Supabase, or network.

## Limitations
The payload digest detects accidental transport corruption, not malicious replacement of both payload and digest. Use an independently preserved DH-82 root hash for whole-archive replacement detection. Hashes are not signatures or identity/consent proofs. No durable storage, authentication, multi-user merge, or production UI is implemented.

## Verification
Eleven Node tests authored; exact-branch execution is **NOT VERIFIED**. Real archive interoperability and downstream DH-77 ingestion remain **REQUIRES TEST**.
