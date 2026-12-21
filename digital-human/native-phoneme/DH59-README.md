# DH-59 — DH-18 morph-target binding adapter

## Purpose
Applies a DH-18 animation sample to an existing Three.js-style mesh exposing:
- `morphTargetDictionary`
- `morphTargetInfluences`

The caller must inspect the actual model and supply exact face/viseme channel-to-morph-target names. No target names are guessed.

## Behavior
- Writes face and viseme weights in [0, 1].
- Combines channels sharing one morph target using the maximum weight.
- Supports strict missing-target failure or explicit skip mode.
- Can reset only the targets controlled by this adapter.
- Leaves unrelated morph-target influences unchanged.

## Current project limitation
The existing production `digital-human-real/digital-human-real.html` is an image-sequence player, while `js/aivault-dark-star-avatar.js` draws a 2D Canvas avatar. The standalone GLB preview loads an external GLB and does not establish that the production Dark Star/Dawn model has facial morph targets. Therefore this adapter is a tested renderer bridge, not proof of live character rendering.

## Validation
Synthetic Three.js-style mesh fixtures only. The actual Dark Star/Dawn GLB morph-target dictionary, real renderer, browser and iPhone Safari remain REQUIRES TEST.
