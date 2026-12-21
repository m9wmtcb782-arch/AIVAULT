# DH-73 — DH-69 reviewed timeline to standard GLB animation

DH-73 converts the existing DH-69 human-reviewed morph timeline into standard glTF 2.0 animation channels targeting `weights`.

## Gate and provenance
- Requires DH-69 schema `aivault.dh69.reviewed-viseme-morph-timeline.v1`, status `READY_FOR_DH59_SCENE_ADAPTER`, complete human-reviewed alignment, approved-only mapping status, and no upload/persistence.
- Requires caller-supplied Git blob SHA-1 for the exact GLB bytes and equality with the DH-69 mapping asset SHA-1 and model manifest SHA-1. DH-73 does not compute the Git blob SHA-1 itself; caller must verify the bytes before passing the value.
- Candidate-only, partial, blocked or unreviewed outputs are rejected.
- The committed DH-56 registry is currently documented as candidate-only; production DH-69 output remains blocked until real DH-39 rights-cleared singing/mixed-corpus evidence and human-approved mappings exist.

## Export
- Reads the DH-57 per-frame node weight arrays.
- Matches each node to its named glTF node and mesh in the pinned model manifest, and verifies the GLB `mesh.extras.targetNames` order exactly matches the manifest before writing weights.
- Writes one standard glTF animation weights channel per participating node, with a shared time accessor (including required `min` / `max`) and flattened scalar output accessor per node.
- Preserves the actual final sampled timestamp; frame-grid sampling may end before audio duration, but no frame may exceed the declared duration.
- Preserves existing GLB geometry, morph targets and animations.

## Limits
- The primary GLB BIN buffer must be URI-less and fit within the BIN chunk. Additional buffers are allowed only as inline `data:` URIs or the explicitly marked URI-less `EXT_meshopt_compression` fallback whose bufferViews all reference compressed data in buffer 0.
- Remote/relative external buffer URIs and arbitrary URI-less extra buffers are rejected; this prevents an exported GLB from triggering unreviewed network fetches.
- One primitive per animated mesh node, unique node names and existing morph targets are required.
- Only the exact manifest-listed nodes represented in the DH-69 frame set are animated.
- Does not play audio, render frames, change mappings or approve linguistic candidates.
- No real audio accuracy claim; human-approved mapping evidence remains required.

## Verification
Twelve Node tests cover rights/review gates, standard glTF input-accessor bounds, target-name/order mismatch rejection, valid frame-grid endpoints, inline data URI preservation, the pinned Dark Star meshopt fallback layout, and rejection of remote/ambiguous buffers. DH-81 browser smoke additionally exports a synthetic test timeline into the actual pinned Dark Star GLB and loads it with Three.js; the animation evidence remains synthetic. Exact PR-head CI execution and playback in a real glTF viewer/iPhone Safari are NOT VERIFIED / REQUIRES TEST.
CPU-only JavaScript. No paid APIs, Supabase writes, secrets, roles, deployment workflow or second-base repository changes. Rollback: close this Draft PR or revert its three files.
