# DH-52 — GLB morph-target viseme binding

## Purpose
Bind DH-51 mouth viseme events to explicit morph target names and sample/apply weights on a GLTF-style mesh.

## API
- `bindDH52MorphTargets(mesh, timeline, visemeToMorphTarget)`
- `sampleDH52MorphFrame(binding, timeline, timeMs)`
- `applyDH52MorphFrame(mesh, binding, timeline, timeMs)`

The mesh shape is compatible with the `morphTargetDictionary` and `morphTargetInfluences` fields exposed by Three.js GLTF mesh primitives, without importing Three.js.

## Guarantees
- Explicit caller mapping only; never guesses a morph target name.
- Missing targets are reported.
- Samples bounded blend-in / blend-out envelopes.
- Clears stale weights each frame.
- Ignores events requiring review.
- Checks source audio provenance before sampling.

## Limitations
- This module does not load GLB files, traverse a scene, or create morph targets.
- Actual facial quality depends on the GLB containing correctly authored morph targets and the caller providing correct mappings.
- No browser, iPhone Safari, real voice, or singing test has been run.
