# DH-57 — GLB morph target binary decoder

## API
decodeDH57GlbMorphTargets(arrayBufferOrView, options)

## What it does
- Parses GLB 2.0 JSON and BIN chunks with strict bounds checks.
- Runs DH-56 morph accessor structural validation first.
- Decodes embedded buffer 0 FLOAT VEC3 morph POSITION/NORMAL/TANGENT deltas.
- Handles accessor byte offsets and interleaved byte strides.
- Rejects sparse accessors, external buffers, non-finite values and oversized decode budgets.
- Returns typed Float32Array deltas with per-axis min/max.

## Limits
- No external .bin loading, sparse expansion, quantized morph attributes or base-mesh deformation.
- No WebGL/Three.js rendering.
- Decoded deltas are geometry data, not proof of natural mouth movement.
- Test fixtures are synthetic; no production GLB asset has yet been decoded.
