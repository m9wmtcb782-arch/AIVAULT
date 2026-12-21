# DH-61 — Dark Star GLB Runtime Lab

## Purpose
An isolated browser page for loading the actual AIVAULT-owned Dark Star GLB and applying DH-60 morph mappings to the real Three.js meshes. It does not replace the production renderer.

## Page
`digital-human/dh61-dark-star-glb-runtime-lab.html`

The page loads:
- `../assets/dark-star/technical-dark-star-avatar.glb`
- Three.js / GLTFLoader pinned to 0.160.1
- The Three.js MeshoptDecoder module, registered with `GLTFLoader.setMeshoptDecoder()`
- DH-18 animation sampling and DH-60 model-specific morph mapping

The GLB declares `EXT_meshopt_compression`, `KHR_mesh_quantization`, and `EXT_texture_webp`. GLTFLoader documents support for these extensions; MeshoptDecoder registration is required for the meshopt-compressed data.

## Manual test cues
- Neutral reset
- Jaw open
- Smile
- Bilateral eye blink
- AA viseme
- PP viseme

The page reports whether the real head and lower-teeth meshes were found and whether all configured morph target names exist.

## Validation status
- Source page and model path committed to the DH-61 feature branch.
- Actual browser load and render: REQUIRES TEST.
- iPhone Safari: REQUIRES TEST.
- WebAssembly/Meshopt decoder availability and CDN reachability: REQUIRES TEST.
- Visual semantics of each morph target: REQUIRES HUMAN REVIEW.
- No Actions run is claimed.

This is an isolated test page only. No production page, role, Supabase resource, paid API, or GitHub Actions workflow is changed.
