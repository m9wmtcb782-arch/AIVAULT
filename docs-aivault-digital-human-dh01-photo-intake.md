# AIVAULT Digital Human Engine — DH-01 Photo Intake

## Objective
Establish a versioned, privacy-conscious input contract for one or more authorized portrait photographs before implementing image decoding or 3D reconstruction.

## Added
- `digital-human/photo-input.mjs`: validates photo-set manifests, explicit subject/reconstruction/usage consent, supported image MIME types, dimensions, byte budgets, SHA-256 metadata, unique asset IDs, and view labels.
- `tests/digital-human-photo-input.test.mjs`: validation and privacy-boundary tests.
- This stage returns metadata only. It does not accept image bytes, upload or persist photographs, inspect faces, infer identity/attributes, generate 3D geometry, or claim a digital human has been created.

## Input guidance
For best reconstruction quality, collect consented front, left/right three-quarter, left/right profile, and rear views under consistent lighting. A single photo may seed a draft but cannot reveal occluded surfaces; those regions must be marked as estimated in later reconstruction output.

## Security and privacy
- Require explicit subject consent, reconstruction-purpose consent, and confirmation of usage rights.
- Do not infer consent from possession of a photograph.
- Do not return arbitrary source paths or personal metadata.
- The SHA-256 value is supplied by a future trusted upload/inspection layer; this validator does not hash file contents.
- Actual image decoding must later validate file signatures and decoded dimensions; MIME metadata alone is not a security boundary.

## Not implemented yet
- Upload/storage lifecycle and deletion controls.
- Image decoding, face landmark detection, camera calibration, photogrammetry, neural 3D reconstruction.
- Mesh/texture generation, rigging, animation, lip sync, renderer.
- Hardware acceleration and GPU backend.

## Verification
Test suite: `tests/digital-human-photo-input.test.mjs`.
Status: REQUIRES TEST until run against this exact branch.
