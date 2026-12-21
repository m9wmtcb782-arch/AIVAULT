# DH-62 — glTF 2.0 Morph-Target Export

## Purpose
DH-62 embeds DH-61 POSITION delta arrays into a caller-provided glTF 2.0 binary GLB as standard mesh primitive morph targets.

## Requirements
- One GLB with one buffer, one target mesh primitive and a POSITION accessor.
- GLB POSITION vertex count must match DH-61 vertex count.
- The target primitive must not already contain morph targets.
- DH-61 target names are written to mesh extras targetNames; default mesh weights are zero.

## Output
- Adds aligned FLOAT/VEC3 accessors and ARRAY_BUFFER bufferViews for each target.
- Extends the GLB BIN chunk and updates JSON buffer byteLength.
- Leaves the original base geometry and existing GLB data intact.
- Does not embed normal deltas. Renderer must recompute normals or use a suitable normal strategy.

## Limitations
- Current DH-17 GLB exporter emits one mesh primitive and no face morph targets, which is the intended initial integration shape.
- Multiple primitives, multiple buffers, pre-existing morph targets and nonstandard GLB layouts are rejected.
- Does not create facial geometry, infer landmarks or assign viseme semantics.
- Browser loader, visual deformation, iPhone Safari and real singing remain REQUIRES TEST.

## Validation
Six synthetic tests are authored; exact PR head execution is NOT VERIFIED.

## Rollback
Close the DH-62 PR or revert its three files. No production branch, workflow, Supabase project, existing role or second-base repository is modified.
