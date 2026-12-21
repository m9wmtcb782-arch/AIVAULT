# DH-58 — CPU morph target deformation

## API
applyDH58MorphWeights({ basePositions, morphTargets, weights }, options)

## Behavior
- Consumes caller-provided base POSITION Float32Array/Float64Array.
- Consumes DH-57-style POSITION morph delta arrays with stable targetIndex values.
- Applies glTF-style additive weighted deltas on CPU:
  `Pfinal = Pbase + Σ(weight[i] × delta[i])`.
- Defaults weights to the safe range [0, 1], validates all inputs and output values.
- Returns a new Float32Array and never mutates source arrays.
- Enforces a bounded component budget.

## Limits
- No GLTF loader or scene graph binding, no GPU/WebGL upload.
- Does not update normals/tangents or recompute normals.
- Requires matching topology and vertex ordering between base positions and each morph target.
- Synthetic unit tests only; no real avatar face has been deformed or visually evaluated.
