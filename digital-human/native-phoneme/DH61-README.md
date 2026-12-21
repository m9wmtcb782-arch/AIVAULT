# DH-61 — Landmark-Driven Facial Morph-Target Builder

## Purpose
DH-61 authors glTF-compatible POSITION morph-target deltas for a caller-provided facial mesh. It uses explicit vertex landmarks, influence radii and displacement vectors. It does not infer facial topology or invent landmark locations from an ordinary photograph.

## Input
- A mesh POSITION array in a documented coordinate space.
- A landmark dictionary mapping reviewed landmark names to exact vertex indices.
- Named target definitions with one or more controls. Each control identifies a landmark, radius and 3D displacement vector.
- Optional maximum displacement cap.

## Output
- One Float32 POSITION delta array per target, three components per vertex.
- Explicit provenance for landmark indices and deformation method.
- No phonetic channel mapping is assigned. DH-60 remains responsible for mapping reviewed viseme channels to rig target names.

## Limitations
- This does not create a face mesh, discover landmarks, or generate topology.
- Radial falloff is a deterministic deformation primitive, not a learned facial muscle model.
- Normal deltas are not generated; the renderer must recompute normals or use an appropriate normal strategy.
- Real facial mesh topology, landmark placement, target semantics, blendshape quality, browser performance and iPhone rendering remain REQUIRES TEST.

## Validation
Eight synthetic tests are authored. Exact PR head execution is NOT VERIFIED.

## Rollback
Close the DH-61 PR or revert its three files. No production branch, existing role, workflow, Supabase project or second-base repository is modified.
