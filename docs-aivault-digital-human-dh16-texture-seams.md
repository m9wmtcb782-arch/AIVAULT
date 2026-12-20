# DH-16 — Texture Seam Padding and Conservative Photo Color Balance

## Implemented
- Estimates bounded per-camera RGB gains from shared DH-14 visible mesh vertices using median sampled colors.
- Applies optional global per-camera RGB gains before invoking DH-15 texture atlas generation.
- Dilates chart-edge RGB values into a configurable padding ring within each triangle chart cell.
- Keeps padding alpha at zero and emits a padding mask, preserving visible silhouette and allowing filtering/mipmap sampling to avoid color bleed.
- Preserves source SHA-256 provenance and atlas coverage.

## Explicit limits
- Color correction is a global per-camera RGB gain approximation. It is not intrinsic albedo recovery, gamma/gamut matching, local illumination correction or a guarantee of seamless color.
- Shared-vertex sampling can be biased by different visible surfaces and lighting. Gains are bounded and can be disabled.
- Padding is confined to each triangle's chart cell. It does not stitch UV islands, solve geometric seams, or blend discontinuous surface colors.
- No image inpainting or fabricated missing-region content is generated.

## Verification
- Synthetic tests cover gain estimation, padding with alpha preservation, atlas generation, provenance rejection and parameter bounds.
- Tests are authored but have not been executed in this environment.
- Real multi-view photographs and visual seam inspection remain REQUIRES TEST.

CPU JavaScript only. No CUDA, paid APIs, Supabase, secrets, agent roles, workflow edits or existing UI changes. Rollback: close PR or revert commits.
