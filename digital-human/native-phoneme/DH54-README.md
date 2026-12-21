# DH-54 — glTF / GLB morph-target capability inspector

## Purpose
Inspect a parsed glTF 2.0 JSON document and report whether meshes in the active scene contain usable morph-target structures.

## API
- inspectDH54GltfMorphTargets(gltfJson)
- createDH54ExplicitVisemeMap(capabilityReport, meshIndex, visemeToTargetName)

## Checks
- Primitive targets arrays and POSITION/NORMAL/TANGENT accessors.
- Target-count consistency across mesh primitives.
- mesh.extras.targetNames uniqueness and target-count alignment.
- Mesh default weights and node-to-mesh references.
- Animation channels targeting weights.
- Active-scene membership.
- Explicit viseme-to-target mapping; unknown names are reported, not guessed.

## Limitations
- Parsed-JSON inspection only; no binary GLB decoding, file download, or rendering.
- Morph-target presence does not prove good facial deformation.
- Models without named targets require manually reviewed mapping.
- Browser/iPhone and actual avatar GLB validation remain REQUIRES TEST.
