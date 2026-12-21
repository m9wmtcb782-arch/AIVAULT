# DH-60 — Dark Star GLB Morph Mapping

## CONFIRMED model metadata
Inspected the AIVAULT-owned `assets/dark-star/technical-dark-star-avatar.glb` on `main`.
- Git blob SHA-1: `a73ecfec3d383ec27b9f50642e039bf1427f1c18`
- GLB header: version 2; declared file length 2,474,804 bytes
- Head mesh: `H_DDS_HighRes`, 65 morph targets
- Lower teeth mesh: `h_TeethDown`, 31 morph targets
- Skeleton: 114 joints
- Embedded animation clips: 0

The mappings in this module use target names read from the GLB JSON metadata. They are not inferred from a generic avatar standard.

## Implementation
- Extends DH-59 to allow one DH-18 channel to drive multiple morph targets.
- Maps DH-18 face and viseme channels onto the inspected head mesh.
- Maps phoneme-related visemes onto the lower-teeth mesh as well.
- Strictly checks target existence before writing weights.
- Preserves unrelated morph influences.
- Reports channels without a sufficiently direct model target instead of guessing.

## Known unmapped channels
- Face: `browInnerUp` (the GLB has several brow targets, but inner/outer semantics are not verified).
- Visemes: `sil`, `nn`, `RR` (no sufficiently direct named target was confirmed).

## Validation
- Tests use synthetic Three.js-style mesh objects populated with exact target names copied from inspected GLB metadata.
- This does not load the real GLB through Three.js, test EXT_meshopt_compression decoding, or render facial deformation.
- Browser, actual GLB loading, actual renderer playback, and iPhone Safari remain REQUIRES TEST.
- The production avatar page still uses image-sequence rendering; this PR does not switch production UI to a GLB renderer.

No external model weights, paid services, APIs, backend, Supabase, existing roles, workflows, or production renderer are changed.
