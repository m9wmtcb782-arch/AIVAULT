# DH-85 — Browser-native audio review archive

## Purpose
A standalone browser tool for building, verifying, and comparing DH-82/DH-83 archives from local DH-79 review exports. It uses Web Crypto and browser file APIs; it does not import Node.js modules.

## Browser workflow
1. Open `dh85-browser-archive.html` over HTTPS.
2. Select the DH-79 JSON review envelope (`DH78_REVIEW_EVENTS_V1`).
3. Optionally select DH-81 adjudication records and separately validated DH-76 distance records.
4. Create and save the DH-83 portable archive.
5. Later, select the portable archive to verify it or compare it with another archive.

The page reads files locally in the current browser tab. It does not upload files or call a backend. The output archive uses the same DH-82/DH-83 schema and SHA-256 canonicalization as the Node implementation.

## Runtime
- Modern browser with Web Crypto and File APIs.
- HTTPS is required for reliable Web Crypto access.
- Designed to be responsive on mobile screens, but iOS Safari download/file-picker behavior has not yet been manually verified.

## Input shapes
- Reviews: object with `schema: "DH78_REVIEW_EVENTS_V1"`, `exportedAt`, and non-empty `events` array.
- Adjudications: optional array, or object containing `adjudications` or `events`.
- Distances: optional array, or object containing `distances`. Values must originate from a separately validated DH-76 comparison; this page does not calculate or infer them.

## Integrity boundaries
- SHA-256 detects changes against an independently preserved root hash; it is not a signature, identity proof, consent proof, or authenticated timestamp.
- Reviewer/adjudicator IDs remain self-declared.
- No persistent storage, multi-user authentication, or server audit ledger exists.
- No model training, audio transcription, singing alignment, lip-sync inference, or rendering occurs in this tool.

## Verification
Ten Node 22 tests cover DH-82 wire-format parity, DH-83 cross-import, Web Crypto hashing, tamper rejection, deep-freeze behavior, and conflict classification. Local Node test execution passed 10/10. Real browser, iPhone Safari, file download, accessibility, and end-to-end corpus ingestion remain REQUIRES TEST.
