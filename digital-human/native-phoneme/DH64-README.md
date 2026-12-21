# DH-64 — Loaded avatar capability audit

## API
`auditDH64LoadedAvatar(gltf, timeline, mapping)`

## What it checks
- Inspects the already-loaded GLTF runtime scene for morph-capable meshes and actual runtime morph target names.
- Uses `gltf.parser.json` when available to run the DH-54 source glTF structural inspection.
- Correlates source mesh nodes and runtime meshes by unique node name and morph-target count.
- Requires explicit viseme-to-target mappings through DH-63; never guesses semantic names.
- Flags duplicate names, target-name mismatches, source/runtime mismatches and missing source JSON.

## Limits
This is an evidence and compatibility audit, not a face-quality score. Matching names/counts do not prove that a morph deforms the intended anatomy. The module does not load a GLB, edit the model, upload files, or render frames. Actual avatar assets must be supplied locally in the DH-62 lab. Visual review, browser/WebGL and iPhone Safari remain REQUIRES TEST.
