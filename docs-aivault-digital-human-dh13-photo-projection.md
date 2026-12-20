# DH-13 — Calibrated Photo Projection Contract

## Purpose
Project DH-12 mesh vertices into calibrated source photographs and preserve per-view UV candidates. This is the bridge between reconstructed geometry and a later texture-fusion stage.

## Input
- DH-12 procedural mesh with positions and normals.
- At least two calibrated views, each with a 3×4 world-to-pixel projection matrix, camera center in the same world coordinate frame, source dimensions, SHA-256 and optional quality weight.
- Camera matrices and camera centers must share the same calibration frame and correspond to the exact source image dimensions/orientation.

## Output
- Per-vertex top-left-origin normalized UV.
- Chosen source-view index and all eligible view candidates.
- Positive-depth and image-bounds checks.
- Front-facing selection based on vertex normal and camera center.
- Source image hashes and coverage counters.

## Explicit limits
This stage does not read or sample photo pixels, perform z-buffer/occlusion tests, fuse images, create a packed texture atlas, correct lens distortion, or refine geometry. Vertex-level UVs alone do not solve triangle seams or texture bleeding. These are future stages and real multi-camera calibration remains REQUIRES TEST.

## Verification
Synthetic tests cover projection, facing selection, candidate retention, out-of-view rejection and malformed input. Tests are authored but have not been executed in this environment.

CPU JavaScript only. No CUDA, paid APIs, Supabase, secrets, agent roles, workflows, or existing files changed. Rollback: close PR or revert commits.
