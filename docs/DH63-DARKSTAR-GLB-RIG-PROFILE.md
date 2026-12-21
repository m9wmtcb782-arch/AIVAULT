# DH-63 — Dark Star GLB rig profile

## Verified source asset
The DH-62 GitHub Actions audit parsed the checked-in `assets/dark-star/technical-dark-star-avatar.glb`:
- 2,474,804 bytes; 8 meshes.
- 96 morph targets across the mesh primitives.
- 31 heuristic facial-name matches, including lip, jaw, mouth, eye and brow names.
- 8 skins, each declaring 114 joints.
- No embedded animations and no glTF weight animation channels.

Examples of actual target names include `h_expressions.MouthOpen_h`, `h_expressions.MPB_Up_h`, `h_expressions.FV_h`, `h_expressions.S_h`, `h_expressions.SH_CH_h`, `h_expressions.KG_h`, and vowel targets such as `t_AE_AA_h`, `t_AO_a_h`, `t_UH_OO_h`.

## Runtime API
`createDH63DarkStarRigProfile({ mesh, meshId?, visemeControls })` reads a host-loaded GLTF mesh's real `morphTargetDictionary` and `morphTargetInfluences`. It creates a rig control for each actual morph name and DH-57 target binding configuration.

`createDH63DarkStarLiveFacePipeline({ mesh, meshId?, visemeControls, audioClock, phonemeTimeline, expectedSourceAudioSha256, ... })` composes that profile with DH-61. The host must load the GLB and pass the actual face mesh, audio clock, DH-55 phone timeline and reviewed mapping.

## Mapping policy
- Morph target names are taken from the live mesh dictionary, never hardcoded as if they were guaranteed on every model revision.
- Viseme weights are explicitly caller-supplied and validated against actual target names.
- This module does not invent a universal Mandarin or singing phoneme-to-viseme mapping.
- Unknown targets, duplicate indices, invalid influence arrays, bad ranges and source-hash mismatches are rejected before mesh mutation.
- Disposal can restore original morph weights.

## Verification
Unit tests use a Three.js-compatible mock mesh shape. They validate dictionary discovery, strict name checks, end-to-end DH-61 control writes and baseline restoration.

## Limits
- The checked-in GLB was structurally audited in CI, but it has not yet been loaded in a real Three.js/WebGL browser session.
- The 31 facial-name matches are heuristic; actual deformation and face-region assignment still require visual validation.
- A caller-reviewed viseme map is still required; no production phoneme-to-viseme map is claimed.
- Real speech/singing, visual lip-sync quality, audio latency and iPhone Safari remain NOT VERIFIED.
