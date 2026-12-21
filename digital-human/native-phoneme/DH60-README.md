# DH-60 — Configurable Viseme to Morph-Target Adapter

## Purpose
DH-60 converts DH-59 viseme channel weights into caller-configured morph-target influences. It is a runtime adapter for a host-provided face rig, not a face model or a universal phonetic mapping.

## Interface
`createDH60MorphTargetAdapter(meshes, mapping)`

Each mesh exposes:
- `morphTargetDictionary`: target name to numeric index.
- `morphTargetInfluences`: mutable numeric influence array.

The mapping explicitly defines each DH-48 viseme channel's target mesh, morph target name and gain. Multiple channels can contribute to one target; contributions are summed and clamped to [0,1]. Every frame clears inactive managed targets to avoid stale mouth shapes.

## Important dependency
DH-19 currently exports face/viseme curves as glTF extras only and documents that face morph targets are NOT PRESENT in the DH-12 mesh. Therefore DH-60 requires a face rig that actually exposes morph targets. It does not manufacture missing geometry or claim the current DH-12/19 GLB can deform a face.

## Guardrails
- No guessed mapping weights: the rig mapping and gains must be supplied and calibrated by the caller.
- No automatic phonetic learning, ASR, source separation, model training or audio upload.
- No dependency on Three.js; a compatible renderer can adapt its mesh objects to the small interface.
- No network, paid APIs, Supabase, workflow, existing role or second-base changes.

## Validation
Eight synthetic Node tests are authored. Execution on this exact PR head is NOT VERIFIED. A real blendshape face rig, browser renderer, iPhone Safari and singing-perceptual evaluation remain REQUIRES TEST.

## Rollback
Close the DH-60 PR or revert its three files. No production branch is modified.
