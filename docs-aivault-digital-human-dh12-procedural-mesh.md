# DH-12 — Procedural Human Mesh Core

Builds a CPU-generated low-poly surface scaffold from DH-11 calibrated multi-view 3D joints.

- Indexed triangle geometry: positions, normals, indices, four-slot skin joint IDs and normalized weights.
- Tapered tubes follow available triangulated skeleton edges.
- A torso bridge interpolates between shoulder and hip centers.
- Optional head ellipsoid requires an explicit caller-supplied center and three radii.
- Radius parameters are in camera-calibration world units; coarse defaults are not measurements inferred from photos.

Input must be aivault-multiview-3d-v1 with calibrated depth and all 17 triangulated joints. DH-10 single-view 2.5D data is rejected.

Limitations: not photo-fitted anatomy, watertight topology, realistic hands/feet, facial topology or texture. Bone tubes and torso may have gaps/intersections. Head geometry is an explicit estimate. Skin weights are a binding scaffold; deformation/smoothing are future work. Real camera capture and visual inspection remain REQUIRES TEST.

Synthetic tests validate topology, finite geometry, index bounds, weight normalization and invalid input rejection. They are not real-camera validation.

CPU JavaScript only. No CUDA, paid APIs, Supabase, secrets, roles, workflows, or existing files modified. Rollback: close PR or revert its commits.
