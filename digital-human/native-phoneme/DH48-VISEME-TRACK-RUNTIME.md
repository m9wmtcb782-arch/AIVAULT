# DH-48 track runtime — Native CPU DH-48 Viseme Track Runtime

## Purpose
DH-48 emits simultaneous viseme channel tracks (`visemeTracks`). The merged DH-56 morph-target runtime consumes categorical frame events (`frames[].viseme`). These are different data contracts. DH-48 track runtime directly consumes DH-48 multi-channel tracks and applies caller-supplied channel-to-morph-target profiles to a caller-provided mesh.

## API
```js
const controller = createDH48VisemeTrackMorphController({
  mesh, // morphTargetDictionary + morphTargetInfluences
  visemeProfiles: {
    PP: { jawOpen: 0.8 },
    aa: { jawOpen: 0.2, mouthWide: 0.7 }
  },
  aggregation: "max",
  smoothingMs: 35
});
controller.setTimeline(dh48Timeline);
controller.updateFromAudio(audioElement, 16.67);
```

## Guarantees
- Consumes the DH-48 schema and its multi-channel keyframes.
- Accepts a valid silence-only DH-48 timeline with an empty `visemeTracks` array and holds controlled targets at neutral; a missing `visemeTracks` array remains invalid.
- Supports simultaneous channels and interpolates each channel's weight over time.
- Snapshots validated profiles and keyframes so later caller mutation cannot silently alter the active timeline.
- Requires caller-supplied mappings; no blendshape names or weights are fabricated.
- Supports conservative `max` aggregation or explicit `sum-clamped` aggregation.
- Uses audio currentTime as the clock and preserves source audio SHA-256.\n- At and beyond the timeline end, the final track keyframes determine the output; DH-48 timelines should end at neutral zero weights.\n- `deltaMs` is the host render loop's elapsed wall-clock frame time for smoothing, not an assumed audio-frame interval; pass the measured frame delta when available.
- Does not touch morph targets outside the supplied profiles.
- CPU-only JavaScript; no network, paid API, GPU, renderer or database dependency.

## Limits
- This does not create a face rig, generate blendshapes, load a GLB or render a scene.
- Real GLB morph-target compatibility and phonetic suitability of the supplied profiles are NOT VERIFIED.
- Synthetic tests do not establish singing lip-sync quality.
- Browser/iPhone Safari and rights-cleared real audio remain REQUIRES TEST.
