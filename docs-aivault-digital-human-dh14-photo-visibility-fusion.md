# DH-14 — CPU Photo Visibility and Multi-view Blend Weights

## Purpose
Add geometric visibility tests after DH-13 projection. Each projected mesh vertex casts a segment ray from the calibrated camera center to the vertex. Intersections with nearer mesh triangles mark that camera candidate occluded. Remaining candidates receive normalized blend weights based on facing, caller-supplied image quality and a mild image-edge penalty.

## Input
- DH-12 indexed mesh positions, normals and triangle indices.
- DH-13 per-vertex candidate UVs.
- Original calibrated camera records in the same order as DH-13 sourceViews, including camera centers, 3×4 projection matrices, source dimensions and source SHA-256.

## Output
- Per-vertex visible/occluded view counts.
- Per-view source selection statistics.
- Normalized multi-view blend weights and primary source view.
- Unmapped vertices remain unmapped; no synthetic photo source is invented.

## Limitations
This is vertex-ray visibility, not a full triangle rasterizer or per-pixel z-buffer. It does not read image pixels, blend actual RGB values, perform seam-aware texture fusion, generate a packed atlas, or refine geometry. The blend weights are a recipe for the next pixel/texture stage, not proof that image fusion has occurred. Sparse vertex tests may miss occlusion within large triangles.

## Verification
Synthetic tests cover visible-view weights, nearer-triangle occlusion, unmapped vertices and malformed provenance/geometry. Tests are authored but have not been executed in this environment. Real multi-camera calibration and image validation remain REQUIRES TEST.

CPU JavaScript only. No CUDA, paid APIs, Supabase, secrets, agent roles, workflows or existing files changed. Rollback: close PR or revert commits.
