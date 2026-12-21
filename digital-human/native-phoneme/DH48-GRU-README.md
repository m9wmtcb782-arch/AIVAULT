# DH-48 — Model Checkpoint Integrity

## Scope
DH-48 exports/imports DH-47-trained, DH-46-compatible model weights through a deterministic JSON envelope with a SHA-256 checksum. It is an integrity mechanism, not a signature or model registry.

## API
- `exportDH48Checkpoint(model, options)` validates DH-47 training provenance and DH-46 tensor shapes, canonicalizes the payload, computes SHA-256 with WebCrypto, and returns a JSON checkpoint string.
- `importDH48Checkpoint(checkpoint, options)` enforces a size limit, parses the envelope, recomputes the digest, checks provenance consistency, and validates model tensors before returning the model.

## Integrity semantics
- `checksumVerified: true` means the imported payload matches its embedded SHA-256 digest.
- `signatureVerified: false`: no private-key signature or trusted signer exists.
- `weightsVerified: false`: checksum integrity does not prove training correctness, data quality, model accuracy, or trusted authorship.
- `persisted: false`: this module does not write files, browser storage, databases, or cloud storage.

## Constraints
- Requires WebCrypto SHA-256 support.
- Default checkpoint size limit: 16 MiB; configurable up to 64 MiB.
- The checkpoint includes training sample IDs, audio SHA256 attestations, and speaker split provenance.
- No network, filesystem, CUDA, paid API, upload, Supabase change, or deployment.
- Treat checkpoint strings as untrusted input; import validates size, JSON structure, digest, provenance, and tensors.

## Test
`node --test digital-human/native-phoneme/dh48-checkpoint-integrity.test.mjs`


## Integrity boundary
- SHA-256 verifies checkpoint payload integrity only; it is not a digital signature and does not prove model authorship, data rights, or model accuracy.
- Export/import remains in-memory/local; no persistence or upload is performed.