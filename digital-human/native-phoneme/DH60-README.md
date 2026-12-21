# DH-60 — GLB primitive CPU deformation

## API
`deformDH60GlbPrimitive(glbInput, { meshIndex, primitiveIndex, weights })`

## Pipeline
1. DH-57 parses the embedded GLB JSON/BIN chunks.
2. DH-57 decodes the primitive's base FLOAT VEC3 POSITION accessor and morph POSITION accessors.
3. DH-58 applies explicitly supplied morph weights.
4. DH-60 returns the deformed vertex positions and provenance indices.

## Limits
- Embedded buffer 0 only; external URI buffers and sparse accessors remain unsupported.
- Only FLOAT VEC3 POSITION is applied. NORMAL/TANGENT are not updated.
- Returns CPU arrays only; it does not mutate a Three.js mesh or render.
- Tests use synthetic GLB fixtures. Production GLB, browser rendering and iPhone Safari remain unverified.
