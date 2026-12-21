# DH-56 — CPU facial morph-target runtime

DH-56 connects a DH-55 frame timeline to a caller-provided facial morph-target mesh. It is a renderer adapter, not a face reconstruction, facial rigging, or trained animation model.

## API

```js
const controller = createDH56MorphTargetController({
  meshes, // array of GLTF meshes; alternatively pass one `mesh`
  visemeProfiles, // reviewed caller-supplied viseme -> morph target weights
  smoothingMs: 35
});
controller.setTimeline(dh55Timeline);
controller.updateFromAudio(audioElement, 16.67); // call from host render loop
```

## Guarantees
- Maps only explicitly supplied visemes to actual morph-target dictionary indices across one or multiple GLTF meshes (same target names may have different indices per mesh).
- Rejects unknown visemes, duplicate target indices, invalid neutral weights, invalid hashes and out-of-range timelines.
- Interpolates adjacent frames and applies exponential smoothing.
- Uses audio element currentTime as the synchronization clock.
- Restores captured neutral weights for null/unresolved visemes.
- Does not alter morph targets outside the controller's explicit profile.
- CPU-only JavaScript; no renderer dependency, GPU API, network request, paid service or database.

## NOT VERIFIED / limits
- No default viseme-to-blendshape mapping is fabricated. The actual GLB must expose compatible facial morph targets and a reviewed mapping must be supplied.
- This does not generate blendshapes, reconstruct facial geometry, animate eyes/cheeks/tongue, or implement a complete Three.js scene.
- Tests use a mock mesh. Real GLB, browser rendering, iPhone Safari and real singing playback remain REQUIRES TEST.

`reset()` restores the captured neutral weights for the targets controlled by this controller and disables updates until `setTimeline()` is called again.
