# DH-57 — Dark Star GLTF morph target manifest and bindings

## Asset pin
- GLB: `assets/dark-star/technical-dark-star-avatar.glb`
- Git blob SHA-1: `a73ecfec3d383ec27b9f50642e039bf1427f1c18`
- Morph-bearing nodes: `H_DDS_HighRes` (65 targets), `h_TeethDown` (31 targets).

## Binding contract
The manifest records exact node IDs, target names and target indices. The binding file maps normalized DH-56 rig-control channel names to those exact targets. DH-57 converts the per-frame controls into per-node morph-weight arrays; DH-59 verifies the loaded Three.js scene against the manifest before applying weights.

The binding file now contains 27 channels:
- 24 existing vowel, fricative, affricate, velar, breath and mouth-opening channels.
- 3 bilabial closure channels: `face_mpb_up`, `face_mpb_down`, and `teeth_mpb`.

The added bilabial targets are asset-grounded:
- Face index 10: `h_expressions.MPB_Up_h`
- Face index 11: `h_expressions.MPB_Down_h`
- Teeth index 22: `t_MPB_h`

These targets provide a distinct control path for Mandarin /b/, /p/, and /m/ candidates. The existence and index of the morph targets are verified against the pinned manifest; the correct phone-to-control weights and naturalness still require reviewed Mandarin recordings and visual evaluation.

## Limits
- No default Mandarin phone-to-viseme mapping is asserted by this manifest.
- The [0,1] range is the existing preview page's application clamp policy, not a native GLB constraint.
- DH-57 emits a morph-weight timeline. DH-59 binds it to loaded scene objects. Browser/iPhone Safari and real singing playback remain REQUIRES TEST.
