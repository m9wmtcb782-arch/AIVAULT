# AIVAULT Digital Human — DH-09 MoveNet ONNX Graph Inspector

## Scope

DH-09 adds a local browser diagnostic surface that downloads a pinned MoveNet ONNX artifact, verifies its SHA-256, creates an ONNX Runtime Web WASM CPU session, and reports the graph input/output names and metadata exposed by the runtime.

It does not execute image inference, process a user photo, upload image data, or claim a pose result.

## Fixed model artifact

- Repository: `Xenova/movenet-singlepose-lightning`
- Revision: `1baf53634ad1a1b18749fd8ae205e6265c6077af`
- Path: `onnx/model.onnx`
- SHA-256: `1ad4f8d6c2f776a9967db3993c9ca740bc350104f9d37c151dc183fc29a464ad`
- Published file size: 9.41 MB
- License declared by model repository: Apache-2.0

The hosted file page confirms the immutable revision, file size, and SHA-256. It does not expose the binary graph metadata in its HTML page. Therefore, graph names, dtypes, and dimensions must be captured from an actual local ONNX Runtime session rather than inferred from the model card.

## Implementation

- `digital-human/movenet-onnx-inspector.mjs`: checksum-gated session creation and metadata reporting.
- `digital-human/movenet-model-inspector.html`: standalone browser diagnostic UI.
- `tests/digital-human-movenet-onnx-inspector.test.mjs`: test-double coverage.

The inspector does not assume input/output node names or tensor dimensions. If the runtime does not expose metadata, it reports metadata as unavailable rather than guessing.

## Verification

- Unit tests cover checksum rejection, session creation, graph node reporting, metadata absence, size caps, and malformed sessions.
- These tests use injected test doubles; they do not inspect the real ONNX binary.
- Real browser download, SHA-256, WASM session creation, graph metadata, iPhone Safari, and latency remain REQUIRES TEST until the diagnostic page is run on a real browser.

## Next step

Run the inspector page. Record the exact input and output names, dtypes, and dimensions returned by the runtime. Then DH-10 can implement preprocessing and inference against the observed graph contract, with tensor-shape assertions and an end-to-end test.

## Scope protections

- First-base repository only.
- No Supabase, agent roles/functions, secrets, or GitHub Actions workflows changed.
- No paid API or hosted inference.
- No model weights committed.
- DH-07 segmentation UI and runtime remain unchanged.
