# DH-57 — Morph target binding adapter

## Purpose
DH-57 applies DH-56 named facial-control frames to host-provided morph-target meshes. It is compatible with the common Three.js mesh shape (`morphTargetDictionary` and `morphTargetInfluences`) without importing or bundling Three.js.

## API
`createDH57MorphTargetBinding({ targets, strict = true })`

Each target provides a unique ID, a mesh object and a control map. A control map value can be a morph-target name or an explicit range mapping:
`{ morphTarget, inputMin, inputMax, outputMin, outputMax }`.

The returned adapter provides `apply(frame)`, `restore()`, `dispose()` and `getStatus()`. Strict mode validates every binding before mutating any mesh. Unrelated morph target values are preserved. Baseline weights are captured at creation and can be restored.

## Limits
- Host application must load and own the actual GLTF/Three.js meshes and pass their mesh objects in. This module does not load GLTF, create a renderer, schedule requestAnimationFrame, play audio or sync to a media clock.
- Control-to-morph mappings are caller-authored; no universal facial rig mapping is assumed.
- Morph target weights are clamped to [0,1] after range conversion.
- Browser/WebGL rendering, actual avatar compatibility, visual quality, audio synchronization and iPhone Safari are NOT VERIFIED.
