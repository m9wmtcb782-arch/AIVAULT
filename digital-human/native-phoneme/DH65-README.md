# DH-65 — Real Dark Star GLB Visual Lip-Sync Validation

DH-65 exercises the actual Dark Star GLB, its verified face/teeth morph meshes, and the DH-57 → DH-58 → DH-59 rendering path.

## Validation sequence
1. Neutral / silence
2. Bilabial closure (closed lips)
3. Open vowel A
4. Sibilant S
5. Rounded vowel O
6. Rounded vowel U
7. Bilabial closure
8. Neutral / silence

The sequence uses smoothstep interpolation at 30 fps. It checks that every frame contains all 27 bound channels, every control remains within [0, 1], timestamps are monotonic, and per-frame control changes remain within the configured continuity budget.

## Real model path
- Loads the pinned technical-dark-star-avatar.glb.
- Verifies its Git Blob SHA-1 against the model manifest and candidate map.
- Validates the 65 face and 31 teeth morph targets and all 27 channel bindings.
- Builds a DH-57 morph timeline and applies it to the actual loaded scene with the DH-58 player through the DH-59 scene adapter.

## Boundaries
- Viseme profiles remain CANDIDATE_PREVIEW_ONLY; this is not a pronunciation or lip-shape approval.
- A locally generated silent WAV supplies a synthetic SHA-256 test identifier; the visual sequence itself is driven by the browser monotonic clock. It is not a speech or singing recording.
- No ASR, G2P, forced alignment, singing recognition, source separation, model training, upload, database or paid API is involved.
- Real human visual review, real speech/singing alignment and iPhone Safari remain REQUIRES TEST.
- The report always marks accepted: false and requires human visual review.
