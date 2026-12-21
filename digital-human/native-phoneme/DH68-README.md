# DH-68 — Canonical CTC checkpoint integrity

## Implemented
- Deterministic canonical JSON serialization of the trained DH-67 model and compatibility manifest.
- SHA-256 digest over the complete payload (excluding the digest field itself).
- Strict loader validation for architecture, tensor dimensions, finite parameters, normalization, phone inventory, CTC blank layout, training metadata, feature specification, and model version.
- Optional caller-supplied expected feature specification, phone inventory, and model version checks.
- DH-65 adapter carrying verified model SHA-256 and caller-supplied source-audio SHA-256.

## Checkpoint contents
Only model weights, normalization statistics, and model/feature/phone metadata are serialized. Source audio, speaker IDs, annotation records, and corpus samples are not embedded.

## Runtime
Uses Web Crypto SHA-256 and TextEncoder; supported in modern browsers and current Node runtimes with Web Crypto enabled. No network calls, paid services, or external storage.

## Limits
A matching SHA-256 proves the checkpoint bytes match the supplied digest; it does not prove model accuracy, training-data rights, or trusted provenance. The feature spec must accurately describe the feature extractor used by the caller. No real singing corpus or model accuracy is asserted. DH-65 decoding still requires human review; greedy spans are not forced alignment.
