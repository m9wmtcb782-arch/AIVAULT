# DH-63 — Multi-mesh Morph compatibility inspector

- Enumerates every morph-capable mesh in a loaded GLTF scene.
- Checks only READY viseme events from the DH-51 mouth track.
- Compares explicit user-provided viseme -> morph names against actual morph dictionaries.
- Produces a stable mesh index and explicit mapping only when all READY visemes match.
- Never guesses that e.g. `jawOpen` means a particular phoneme.

Unit tests cover multi-mesh enumeration, mapping, selection and invalid inputs.
This is metadata validation, not a visual-quality or natural-speech accuracy test.
