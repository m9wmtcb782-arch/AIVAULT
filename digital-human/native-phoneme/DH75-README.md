# DH-75 — Local audio-clock facial animation playback

DH-75 builds on DH-74's real Dark Star GLB compatibility check. It provides a browser-local workbench for loading a DH-73 exported facial animation and its matching source audio, then driving Three.js AnimationMixer from the HTML audio element's playback clock.

## Safety and provenance
- The original Dark Star model Git Blob SHA-1 embedded in the DH-73 animation must match the pinned DH-57 model manifest.
- The selected audio SHA-256 must match the DH-73 sourceAudioSha256.
- Selecting a replacement audio file first pauses playback, removes the previous audio source and revokes its object URL. A mismatching replacement stays unloaded; the old audio cannot continue silently.
- Selecting a GLB whose sourceAudioSha256 differs from the currently loaded audio is rejected.
- Only local GLB/audio files are processed in the browser; no upload, persistence, localStorage, backend or Supabase write.
- Three.js 0.180.0 is loaded from the free jsDelivr CDN; user media bytes are not sent to the CDN.
- Input limits: GLB 200 MB; audio 50 MB.

## Playback behavior
- HTMLAudioElement.currentTime is the single playback time source.
- Play, pause, seek, timeupdate and ended events synchronize AnimationMixer.
- The page shows current morph target weights and source hashes.
- MeshoptDecoder is configured for the pinned Dark Star GLB format.

## Verification
The isolated test workflow runs the DH-73 exporter unit tests, DH-74 real Dark Star GLB/Three.js playback smoke test, and DH-75 local audio-clock browser tests in Chromium and WebKit. DH-75 tests use synthetic timeline/audio fixtures and validate timing plumbing, matching hashes and stale-audio clearing. WebKit coverage is a compatibility signal only; it is not an iPhone Safari device test and does not prove real singing recognition or perceptual lip-sync quality.

iPhone Safari, real human singing material, recording A/V drift and production-reviewed DH-69 timelines remain REQUIRES TEST.
