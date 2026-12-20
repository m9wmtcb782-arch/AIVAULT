# DH-10 — CPU 2.5D Rig Core

## Purpose
Convert the DH-08 normalized COCO-17 / MoveNet pose contract into a normalized rig descriptor that downstream skinning and animation systems can consume.

## Output
- 17 named joints with parent relationships, root-relative normalized XY, confidence and 2D local direction/angle.
- 18 topology edges with normalized relative lengths and confidence.
- Root is the midpoint of hips.
- Scale uses shoulder width, falling back to hip width.
- Z is always null for single-view input; depth is explicitly UNOBSERVED.
- Metric bone lengths, calibrated joint-angle limits and occlusion are not inferred.

## Critical limitation
This is a 2.5D rigging scaffold, NOT metric 3D reconstruction, a mesh, or a production-ready skeletal skinning system. Single-view image coordinates cannot reveal hidden geometry or reliable depth. Multi-view calibration or a depth sensor and a separate 3D lifting/reconstruction stage are required.

## Tests
Node unit tests validate contract integration, normalized skeleton topology, fallback scale, malformed input rejection and explicit unknown-depth behavior. They do not validate model inference or visual skinning.

## Constraints
- JavaScript CPU-only; no CUDA, paid APIs, Supabase, secrets, agent-role changes, or workflow changes.
- No existing files modified.
- Rollback: close the DH-10 PR or revert its commits.
