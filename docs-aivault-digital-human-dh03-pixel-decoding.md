# DH-03 — Browser-native pixel decoding

## Implemented
- Uses the browser's native `createImageBitmap` decoder for JPEG, PNG, and WebP.
- Checks the actual first bytes of the Blob and rejects MIME/signature mismatches before decoding.
- Draws the decoded bitmap into a 2D Canvas and reads RGBA pixel data.
- Applies byte, dimension, and total-pixel limits.
- Supports AbortSignal cancellation and closes ImageBitmap resources in a finally block.
- Computes non-transparent/opaque pixel counts and mean RGB values.
- Never returns raw pixel arrays and does not upload or persist images.

## Runtime boundary
This module requires a browser environment with `createImageBitmap` and Canvas/OffscreenCanvas. It is not a Node.js server decoder. Tests use injected decoder/canvas test doubles; they verify signature gating, orchestration, bounds, cleanup, and pixel accounting, not real-browser codec compatibility. Browser support and EXIF orientation behavior still require device testing.

## Not implemented
- Hardened server-side decoder or complete file sanitization.
- Face/person segmentation, landmarks, identity matching.
- 3D reconstruction, mesh, texture, rigging, animation, lip sync, rendering.
- Upload, cloud persistence, or third-party APIs.

## Verification
Test file: `tests/digital-human-pixel-decoder-browser.test.mjs`.
Status: 7/7 Node.js tests passed against the local implementation with injected browser-runtime test doubles. Real browser/iPhone decoding remains REQUIRES TEST.
