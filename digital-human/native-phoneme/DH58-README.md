# DH-58 — Unified face animation controller

DH-58 coordinates DH-56 mouth visemes and DH-57 expression/blink animation with one shared time source.

## API

```js
const face = createDH58UnifiedFaceController({
  mouthController,       // DH-56 controller
  expressionController  // DH-57 controller
});

face.setTimelines({ mouthTimeline, expressionTimeline });
face.updateFromAudio(audioElement, 16.67); // invoke from the render loop
```

## Behavior
- Sends the same millisecond timestamp and frame delta to both animation layers.
- Returns both layer results for diagnostics.
- Provides one reset operation for both layers.
- Leaves target ownership to DH-56 and DH-57; does not create default morph maps.
- Pure JavaScript orchestration; no renderer dependency or network calls.

## NOT VERIFIED / limits
- Does not create a Three.js/WebGL scene or load a GLB.
- Requires caller-supplied compatible morph-target mesh, viseme profiles and expression/blink profiles.
- Node integration tests use a mock mesh. Actual AIVAULT GLB compatibility, browser audio playback and iPhone Safari remain REQUIRES TEST.
