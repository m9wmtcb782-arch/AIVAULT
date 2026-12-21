# DH-63 — Standard glTF Facial Morph-Weight Animation

## Purpose
DH-63 converts an explicitly mapped, timestamped facial/viseme timeline into a standard glTF 2.0 animation channel targeting `path: "weights"`. It consumes a DH-62 GLB containing morph targets and does not synthesize face geometry.

## Input
- DH-62 GLB with one mesh primitive, morph targets and `mesh.extras.targetNames`.
- Timeline: `{ durationSeconds, tracks: [{ channel, keyframes: [{ time, weight }] }] }`.
- Explicit `channelToTarget` map from timeline channel names to existing GLB target names.

## Output
- Adds FLOAT/SCALAR input timestamps.
- Adds flattened FLOAT/SCALAR morph weights (keyframe count × morph-target count).
- Adds a standard glTF animation sampler and channel targeting the mesh node's `weights` path.
- Existing geometry, morph targets and animations are retained.
- Overlapping channels mapped to one target are summed and clamped to [0, 1].

## Boundaries
- No automatic phoneme-to-face semantic mapping: caller must provide and review the mapping.
- No face topology, landmark detection, normal recomputation, renderer or audio playback.
- Does not claim DH-48/56 integration; accepts a renderer-neutral timeline contract.
- Single mesh / single primitive / single buffer scope inherited from DH-62.

## Verification
Six synthetic Node tests are included. Exact PR-head execution and browser/iPhone GLB playback are NOT VERIFIED. Real facial rig and singing perception remain REQUIRES TEST.

CPU JavaScript only. No paid services, secrets, Supabase, roles, workflows, second-base repository or production deployment changes. Rollback: close this Draft PR or revert its three files.
