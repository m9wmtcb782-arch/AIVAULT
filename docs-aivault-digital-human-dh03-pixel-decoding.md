# DH-03 — Browser-native pixel decoding

## Implemented
- Uses the browser's native `createImageBitmap` decoder for JPEG, PNG, and WebP.
- Draws the decoded bitmap into a 2D Canvas and reads RGBA pixel data.
- Applies byte, dimension, and total-pixel limits before pixel analysis.
- Supports AbortSignal cancellation.
- Closes the ImageBitmap in a finally block.
- Computes a minimal pixel summary (non-transparent/opaque counts and mean RGB).
- Never returns raw pixel arrays and does not upload or persist images.

## Runtime boundary
This module requires a browser environment with `createImageBitmap` and Canvas/OffscreenCanvas. It is not a Node.js server decoder and does not itself sanitize files or prove the browser decoder is hardened against every malformed-file exploit. The tests use an injected decoder/canvas test double; they verify orchestration, bounds, cleanup, and pixel accounting, not real-browser codec compatibility.

## Not implemented
- Face/person segmentation, landmarks, identity matching.
- EXIF metadata extraction or guaranteed orientation behavior across browsers.
- 3D reconstruction, mesh, texture, rigging, animation, lip sync, rendering.
- Upload, cloud persistence, or third-party APIs.

## Verification
Test file: `tests/digital-human-pixel-decoder-browser.test.mjs`.
