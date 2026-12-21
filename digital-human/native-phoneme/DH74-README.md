# DH-74 — Real Dark Star GLB export/playback integration check

DH-74 verifies the DH-73 exporter against the repository's actual pinned Dark Star GLB, then loads the exported GLB with the pinned Three.js GLTFLoader and evaluates the animation with AnimationMixer.

## What is checked
- Reads `assets/dark-star/technical-dark-star-avatar.glb` from the checked-out repository.
- Recomputes the Git blob SHA-1 over the exact GLB bytes and requires equality with the model manifest.
- Uses the actual DH-57 model manifest and actual face/teeth morph target inventories (65 face targets and 31 teeth targets).
- Creates a clearly labelled synthetic DH-69 fixture solely for integration testing; it does not claim to be human-reviewed production evidence.
- Exports the fixture through DH-73, parses the result with Three.js GLTFLoader, starts the glTF animation and samples it at 500 ms with AnimationMixer.
- Asserts face and teeth morph weights change to the expected interpolated values.

## Verification boundary
This is a real-asset / real-browser-renderer integration test, but its animation timeline and approval envelope are synthetic test fixtures. It proves file compatibility, morph target wiring and Three.js playback mechanics; it does not prove singing recognition, human-reviewed production eligibility, perceptual lip-sync quality, or iPhone Safari behavior.

CPU/browser test only. No backend, Supabase, paid API, deploy workflow or second-base changes. Rollback: close the Draft PR or revert the DH-74 test and documentation files plus the isolated test-step addition.
