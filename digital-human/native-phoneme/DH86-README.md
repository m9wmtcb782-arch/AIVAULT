# DH-86 — Final human performance review and release-evidence gate

DH-86 consumes a DH-85 local A/B comparison report and records a human decision for that exact media set.

## Required evidence

- Source-audio SHA-256.
- Exported GLB SHA-256.
- Source model Git Blob SHA-1.
- Reference-video SHA-256.
- Audio/video durations, manual video offset and synchronization tolerance.
- At least one manually captured reference-frame timestamp (default approval gate: three).
- DH-82 playback-clock summary within caller-configured thresholds.
- Last measured reference-video clock drift within the DH-85 configured tolerance.

## Human review

The reviewer must provide:
- Reviewer ID, timestamp, evidence reference and review method.
- A rationale for approve, reject or needs_review.
- Five explicit checklist decisions: mouth shapes, viseme transitions, audio/video timing, avatar identity/mesh deformation, and full-duration review.

## Approval semantics

- HUMAN_APPROVED_FOR_REVIEWED_SESSION: explicit human approval and all evidence gates passed.
- REQUIRES_MORE_EVIDENCE: approve was requested, but checklist, frame coverage or timing evidence is insufficient.
- HUMAN_REJECTED: explicit human rejection.
- HUMAN_REVIEW_REQUIRED: reviewer explicitly requested another review.

releaseEligible is true only for HUMAN_APPROVED_FOR_REVIEWED_SESSION. This flag applies to the exact reviewed media hashes and is not a deployment or automatic production-release action.

## Privacy and limits

- The comparison JSON is read locally and hashed in the browser.
- No audio/video/GLB upload, persistence, localStorage, backend, Supabase or paid API.
- The review result records metadata and human decisions; it does not contain media files or screenshots.
- Approval is not independent certification of natural singing lip-sync or phoneme accuracy.
- Real singing corpus validation and iPhone Safari remain REQUIRES TEST.

## Verification

Node tests validate provenance, decision states, checklist gates, minimum frame coverage, clock timing, reviewer evidence and immutability. Playwright tests load synthetic DH-85 reports and verify approval/export and blocked-approval behavior. Synthetic fixtures do not constitute a real avatar quality review.
