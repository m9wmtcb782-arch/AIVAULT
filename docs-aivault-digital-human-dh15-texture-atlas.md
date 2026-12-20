# DH-15 — CPU Multi-view Photo Texture Atlas

## Implemented
- Builds a deterministic per-triangle UV chart layout for the DH-12 indexed mesh.
- Samples caller-provided RGBA8 source-photo buffers with bilinear filtering.
- Interpolates each shared camera's UV coordinates and DH-14 visibility weights barycentrically across triangle texels.
- Blends multiple source photos into an RGBA8 atlas.
- Leaves texels transparent when the triangle has no common visible source camera; no pixels are invented.
- Retains source photo SHA-256 provenance, per-face chart metadata and coverage counts.

## Resource limits
- Source images: at most 40 million pixels each.
- Views: 2–8.
- Configurable triangle, atlas dimension, pixel and chart-cell caps.
- Default atlas maximum: 2048 per dimension and 4,194,304 pixels.
- RGBA output is held in memory; caller owns source image decoding and memory lifecycle.

## Verification boundaries
- Synthetic tests cover triangle rasterization, two-view RGB blending, transparent unsupported regions, provenance mismatch and resource limits.
- Tests are authored but have not been executed in this environment.
- Visibility is inherited from DH-14 vertex-ray tests. This stage does not run a per-texel z-buffer.
- One UV chart per triangle is intentionally simple; no seam stitching, padding dilation, chart packing optimization, texture compression or photo-based geometry refinement.
- Real camera/photo tests and visual inspection remain REQUIRES TEST.

CPU JavaScript only. No CUDA, paid APIs, Supabase, secrets, agent roles, workflow edits or existing UI changes. Rollback: close this PR or revert its commits.
