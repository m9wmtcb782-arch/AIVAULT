# DH-71 — Local visual viseme evidence workbench

DH-71 provides a browser-only review surface for the DH-56 Mandarin phone-to-Dark-Star viseme candidate map.

## Local workflow

1. The page fetches the committed DH-56 candidate map and DH-57 channel-binding manifest from the same static repository origin.
2. The reviewer selects a local DH-39 corpus manifest JSON. DH-39 schema validation runs in the browser.
3. The reviewer selects the exact local audio file and a local reference video. The page computes SHA-256 locally; audio must match the selected DH-39 sample exactly.
4. Audio and video can be played together. The reviewer records observed video-frame timestamps and inspects the candidate profile controls.
5. The reviewer explicitly selects approve, reject or needs_review and records reviewer identity, date and rationale.
6. Approval requires a DH-39 approved singing/mixed sample, matching phone annotation, calibration usage scope, rights/consent confirmation, matching audio hash, video hash, video duration and one to 24 observed frame timestamps.
7. The page invokes DH-70 in the browser and exports a JSON review result. It does not change the committed candidate map.

## Privacy and resource limits

- Corpus manifest, audio and video are processed in the browser only; there is no upload, API call, persistence, localStorage or Supabase write.
- Static JSON/module files are fetched from the same repository origin.
- Audio files are capped at 50 MB and video files at 100 MB.
- Object URLs are used only for local playback and are revoked when replaced.
- The export is a download initiated by the reviewer.

## Evidence semantics

The video SHA-256 and frame timestamps bind the review decision to a specific local reference video and the frames the reviewer says they inspected. This does not independently authenticate the video, prove audio/video recording synchronization, or prove that the chosen profile is natural. Reviewer judgement and real-world accuracy still require human evaluation.

## Verification

The Playwright smoke test loads the page and committed map, imports a synthetic DH-39 manifest and audio file, confirms audio hash matching, verifies that approval is blocked without a local video, records a rejection and exports a review JSON. Synthetic fixtures do not approve any production mapping. iPhone Safari and actual singing/video samples remain REQUIRES TEST.
