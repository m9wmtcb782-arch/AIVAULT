# DH-30 — Offline G2pM Converted-Asset Loader

Connects the JSON artifact produced by DH-29 to the DH-28 JavaScript CPU inference runtime.

- Requires schema version 1, exact upstream repository, immutable revision and Apache-2.0 marker.
- Requires all four pinned upstream Git blob SHA-1 values and exact byte sizes, plus SHA-256 provenance fields.
- Requires exactly 13 known state-dict tensors; validates dimensions, element counts and finite values; converts them to Float32Array.
- Instantiates DH-28 CPU runtime.
- Explicitly keeps weightsVerified=false. A SHA-256 string in a manifest is provenance, not proof of model parity.

No network, filesystem, pickle, storage, upload, Supabase, CUDA, paid API, role or workflow changes. The caller must supply a locally loaded JSON document.

The loader does not re-hash original pickle files because they are not included in the converted JSON. The original files are pinned by their upstream Git blob SHA-1 in the manifest, but the manifest itself is not cryptographically signed. Actual official model output and Python parity remain NOT VERIFIED.

Tests use synthetic weights and validate schema, fingerprint, typed conversion, CPU runtime integration, and allocation caps.