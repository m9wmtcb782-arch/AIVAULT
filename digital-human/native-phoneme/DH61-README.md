# DH-61 — Three.js renderer bridge

## API
`createDH61ThreeMouthPreview({ renderer, scene, camera, gltf, audio, timeline, scheduler, meshName|meshIndex, visemeToMorphTarget })`

## Runtime flow
1. The caller loads a GLTF asset with Three.js GLTFLoader.
2. DH-61 verifies the renderer, scene and camera, then confirms the loaded `gltf.scene` is the render scene itself or a descendant of it.
3. DH-59 discovers the explicitly selected morph-capable mesh and binds DH-52.
4. DH-53 samples the audio element clock and applies morph weights.
5. DH-61 calls `renderer.render(scene, camera)` after audio-clock and state updates.

Three.js is injected by the host application. This module does not fetch dependencies or assets.

## Limits
- A real GLTF scene must already exist and contain correctly named morph targets.
- Viseme-to-morph mapping is explicit; no automatic guessing or target generation.
- Tests use renderer/scene/audio mocks, not an actual browser WebGL context.
- Actual browser rendering, real avatar GLB quality and iPhone Safari performance remain REQUIRES TEST.
