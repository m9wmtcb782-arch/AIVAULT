# DH-59 — GLTF scene mouth controller

## API
- `inspectDH59SceneMeshes(gltf)`
- `createDH59GltfMouthController({ gltf, audio, timeline, scheduler, meshName|meshIndex, visemeToMorphTarget })`

## Integration
- Accepts the loaded GLTFLoader result or its scene root.
- Finds runtime mesh objects exposing `morphTargetDictionary` and `morphTargetInfluences`.
- Requires explicit unique mesh selection and explicit viseme-to-morph names.
- Uses DH-52 to validate and bind the viseme timeline.
- Uses DH-53 to synchronize morph influences to the audio element's currentTime.
- Returns diagnostics and a dispose method.

## Limits
- This module does not fetch or parse GLB assets and does not import Three.js.
- It expects a real loaded GLTF scene and caller-provided audio/timeline.
- Missing/unnamed morph targets are never guessed or synthesized.
- Tests use GLTF-like mock objects; actual browser rendering, production GLB and iPhone Safari tests are still required.
