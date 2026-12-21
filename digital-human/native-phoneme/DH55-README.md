# DH-55 — Manual Alignment Review Ledger

DH-55 records explicit human-accepted corrections to DH-47 forced-alignment boundaries.

- Binds review batches to the source audio SHA-256.
- Preserves original segments and records accepted corrections with reasons.
- Rejects duplicate corrections and invalid or overlapping timelines.
- Preserves source model version metadata.
- Does not train or update any model.

A hash binds the artifact to source bytes; it does not prove usage rights or phonetic correctness.
