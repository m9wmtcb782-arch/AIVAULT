# DH-62 — Local GLB mouth-sync browser lab

Open `digital-human/dh62-mouth-sync-lab.html` through a static HTTP server (not file://).

## Inputs
- One local GLB file (up to 250 MB).
- One local audio file.
- DH-51 performance timeline JSON.
- Explicit viseme -> actual GLTF morph target name mapping.

## Behavior
- Loads GLB using Three.js GLTFLoader 0.180.0.
- Inspects actual loaded scene morph-capable meshes through DH-59.
- Connects the selected single morph mesh to DH-61 renderer/audio bridge.
- Uses audio.currentTime as the playback clock.
- No photo, GLB, audio or timeline upload/persistence.

## Important constraints
- Three.js is loaded from jsDelivr CDN; the AIVAULT bridge/controller modules are local.
- The supplied timeline is NOT generated from the audio. No ASR, singing recognition, G2P, forced alignment or beat detection occurs in this page.
- The first lab version requires one unambiguous morph-capable mesh. Multi-mesh selection UI is not yet implemented.
- It does not create missing morph targets or infer their semantic meaning.
- Browser WebGL, real user GLB, audio codec support, and iPhone Safari remain REQUIRES TEST until actually exercised.
