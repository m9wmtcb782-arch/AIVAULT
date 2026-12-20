# DH-11 — Calibrated Multi-view 3D Triangulation

## Purpose
Lift matching DH-08 / MoveNet 2D joints into calibrated world coordinates using two or more camera views. This is the first geometry-based 3D layer; it does not guess depth from a single image.

## Camera contract
Each view supplies:
- a unique cameraId;
- a 3×4 projection matrix mapping homogeneous world coordinates to pixel homogeneous coordinates;
- a validated AIVAULT pose contract with normalized image XY and source dimensions.

The projection matrices must come from calibrated cameras with known intrinsics/extrinsics and a shared world coordinate frame. Output units are the units used by that calibration.

## Algorithm
- Convert normalized keypoints to pixel coordinates.
- Build two linear projection equations per observation.
- Solve confidence-weighted 3D least squares on CPU using pivoted Gaussian elimination.
- Reproject each solution into every contributing camera.
- Reject degenerate camera geometry, points behind a camera, and excessive RMS pixel error.
- Keep missing/low-confidence joints explicitly unavailable.

## Limitations
- This module does not calibrate cameras, synchronize cameras, match identities, or run pose inference.
- Camera matrices and view correspondence must be correct. Bad calibration produces bad geometry.
- It is not a dense body surface, texture reconstruction, or mesh.
- A single view is never accepted as metric 3D.
- Real photographs and calibrated-camera capture remain REQUIRES TEST.

## Verification
Unit tests use synthetic calibrated cameras and mathematically known 3D coordinates. They validate triangulation, confidence filtering, input rejection, and reprojection gates. Synthetic tests are not real-camera validation.

## Constraints
CPU JavaScript only. No CUDA, paid APIs, Supabase, secrets, agent roles, workflows, or existing files changed. Rollback by closing this PR or reverting its commits.
