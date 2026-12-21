# DH-56 — glTF morph accessor structural validator

## Purpose
Validate the JSON metadata backing morph target POSITION/NORMAL/TANGENT attributes after DH-55 extracts the GLB JSON chunk.

## API
validateDH56MorphAccessors(gltfJson)

## Checks
- Accessor indices, component types, VEC3 format and vertex counts.
- Base POSITION accessor presence and count agreement.
- BufferView and backing buffer index/range bounds.
- Byte offsets, component alignment and interleaved stride.
- Sparse accessors are explicitly flagged for review.

## Limitations
- Does not decode BIN chunk bytes or verify actual float values.
- Does not load external buffers or render the model.
- Sparse accessors are not expanded.
- Structural validity does not prove natural facial movement.
