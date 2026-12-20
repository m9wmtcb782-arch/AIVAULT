# AIVAULT Digital Human — DH-08 Pose Keypoint Contract

## Scope

DH-08 establishes the stable AIVAULT pose-data contract and a pure adapter for MoveNet SinglePose Lightning output. It does not yet download or execute the ONNX model, estimate pose, create a 3D skeleton, or modify the DH-07 segmentation page.

## Model candidate

- Repository: `Xenova/movenet-singlepose-lightning`
- Artifact: `onnx/model.onnx`
- Immutable repository revision: `1baf53634ad1a1b18749fd8ae205e6265c6077af`
- SHA-256: `1ad4f8d6c2f776a9967db3993c9ca740bc350104f9d37c151dc183fc29a464ad`
- Declared license: Apache-2.0
- Approximate artifact size: 9.41 MB
- Official MoveNet SinglePose model card documents a 192×192×3 int32 RGB input (pixel values 0–255) and a float32 [1,1,17,3] output with each point encoded as y, x, confidence.
- The ONNX export's actual graph input/output names, tensor types, and preprocessing behavior have NOT YET BEEN VERIFIED against the binary. Runtime integration is intentionally deferred until those details are inspected.

## Contract

`digital-human/pose-contract.mjs` provides:

- A stable 17-point keypoint vocabulary.
- A skeleton edge topology for drawing and later rig mapping.
- Conversion from flattened [1,1,17,3] MoveNet values into normalized x/y coordinates.
- Source-image pixel coordinate derivation.
- Per-keypoint confidence and a configurable visibility threshold (default 0.3).
- Source image hash and model artifact hash provenance.
- Strict rejection of invalid dimensions, shapes, non-finite values, out-of-range coordinates, and invalid confidence values.

Low-confidence points are marked, not silently deleted. This preserves evidence for downstream review and allows rigging logic to decide how to handle uncertain joints.

## Important distinction

The output is a 2D pose estimate in image coordinate space. It is not a measured 3D skeleton, not a volumetric body reconstruction, and not a replacement for multi-view geometry. A model-predicted 2D point may be uncertain or occluded.

## Verification

- Unit tests validate the adapter and data contract only.
- No real model inference is claimed in DH-08.
- ONNX graph inspection, actual browser/WASM execution, iPhone Safari, inference latency, and pose quality remain REQUIRES TEST.

## Next step: DH-09

Inspect the pinned ONNX binary's graph metadata and preprocessing contract. Only after confirming input/output names, dimensions, dtypes, and normalization should the CPU/WASM runtime loader be connected. Then add browser UI output with skeleton overlay and real-device tests.

## Scope protections

- First-base repository only.
- No Supabase, agent roles/functions, secrets, or GitHub Actions workflow changes.
- No paid API, hosted inference, or model weights committed.
- DH-07 remains unchanged.
