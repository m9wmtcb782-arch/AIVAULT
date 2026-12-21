# DH-56 — CPU morph-target runtime

DH-56 connects a DH-55 frame timeline to a caller-provided facial morph-target mesh. It is a renderer adapter, not a face reconstruction or rigging model.

## API

```js
const controller = createDH56MorphTargetController({
  meshes, // array of GLTF meshes; alternatively pass one `mesh`
  visemeProfiles, // caller-supplied viseme -> morph target weights
  smoothingMs: 35
});

controller.setTimeline(dh55Timeline);
controller.updateFromAudio(audioElement, 16.67); // call from the host render loop
```

## Behavior
- Maps caller-supplied visemes to actual morph-target indices across one or multiple GLTF meshes; a shared target name may have a different index on each mesh.
- Interpolates between adjacent DH-55 frames.
- Uses the audio element currentTime as the synchronization clock.
- Applies exponential smoothing to reduce abrupt mouth movement.
- Restores each mesh's captured neutral weights for null/unresolved visemes, including interpolation into neutral.
- Leaves morph targets not owned by the controller untouched.
- CPU-only JavaScript; no renderer dependency, GPU API, network request or paid service.

## NOT VERIFIED / limits
- No default viseme-to-blendshape mapping is fabricated. The actual GLB must expose compatible morph targets and the caller must supply a reviewed mapping.
- No GLB in this branch has been verified to contain facial morph targets.
- This does not generate blendshapes, reconstruct facial geometry, animate eyes/cheeks/tongue, or implement a complete Three.js scene.
- Node tests use a mock morph-target mesh. Browser, iPhone Safari, real GLB and real audio playback remain REQUIRES TEST.


## Mainline safeguards
- Accepts at most 128 meshes, 512 viseme profiles, 256 controlled morph targets per mesh, 4,096 influences per mesh, 36,000 timeline frames and 10 minutes.
- Timeline frames must be strictly increasing and reference an existing caller-supplied viseme profile.
- Missing profile channels interpolate from the captured neutral weight, not from zero.
- After audio duration the controller returns to neutral; reset preserves the timeline for replay, while clearTimeline deactivates it.
- This is an adapter for an existing morph-target mesh; it does not create a face rig or infer blendshape weights.
