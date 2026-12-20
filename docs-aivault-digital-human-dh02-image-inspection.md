# DH-02 — Image Signature and Header Inspection

## Implemented
- Inspect in-memory Uint8Array/Buffer input only; no upload or persistence.
- Detect JPEG, PNG, WebP from file bytes rather than trusting filename/MIME.
- Parse JPEG SOF, PNG IHDR/chunk structure, and WebP VP8/VP8L/VP8X dimensions.
- Enforce byte and dimension limits.
- Calculate SHA-256 from actual bytes with Node.js crypto.
- Reject declared MIME that disagrees with the detected format.

## Important boundary
This is signature/header inspection, NOT full pixel decoding and NOT image sanitization. PNG CRCs and compressed pixel streams are not fully decoded/validated here. A production upload pipeline still needs a hardened decoder, decompression-bomb protections, orientation handling, color-profile handling, and resource isolation before accepting untrusted images.

No faces are detected, no identity inference occurs, and no 3D mesh is generated.

## Verification
Test file: tests/digital-human-image-inspector.test.mjs
Status: 8/8 tests passed locally against the branch implementation and generated fixtures. This does not constitute full pixel decoding or production decoder validation.
