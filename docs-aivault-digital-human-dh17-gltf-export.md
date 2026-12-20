# DH-17 — CPU glTF 2.0 / GLB Export

## Implemented
- Exports DH-12 indexed positions, normals, indices and four-slot linear skin attributes.
- Emits glTF 2.0 binary GLB with a 17-joint hierarchy, skin, inverse bind matrices and PBR material.
- Embeds caller-provided PNG bytes in the GLB and checks PNG signature/IHDR dimensions against the DH-15/16 atlas.
- Uses little-endian accessors, aligned buffer views, uint16/uint32 indices and position bounds.
- Includes texture and source provenance metadata plus explicit limitations.
- Includes structural GLB validation.

## Input
- DH-12 mesh object, DH-15/16 texture atlas, and PNG bytes encoded from that exact atlas.
- PNG encoding is intentionally caller-owned; this module does not pretend raw RGBA bytes are a PNG.
- Output contains a Uint8Array GLB suitable for a browser Blob with model/gltf-binary.

## Limits
- Identity bind pose only; no animation clips or calibrated joint animation.
- Coarse procedural estimated geometry, not photo-fitted anatomy.
- PNG validation checks signature and IHDR dimensions, not full chunk CRC/decode.
- Independent viewer and mobile Safari loading remain REQUIRES TEST.

## Verification
- Synthetic tests cover GLB structure, 17-joint skin, embedded PNG metadata, mismatched dimensions and invalid weights.
- Tests are authored but have not been executed in this environment.

CPU JavaScript only. No CUDA, paid APIs, Supabase, secrets, agent roles, workflow edits or existing UI changes. Rollback: close PR or revert commits.
