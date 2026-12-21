# DH-81 — Local GLB animation and audio-clock playback verifier

DH-81 is the browser playback/verification stage for a DH-73 exported glTF 2.0 facial weights animation.

## Inputs

- A local GLB containing exactly one DH-73 animation.
- The local source audio whose SHA-256 is embedded in the DH-73 animation extras.
- The pinned DH-57 model manifest and channel-binding manifest loaded from this repository.

## Validation

Before playback, DH-81:
1. Parses GLB v2 JSON/BIN chunks; rejects external network buffers/images and unknown chunks, while allowing embedded `data:` buffers and the explicit URI-less `EXT_meshopt_compression` fallback layout used by the pinned Dark Star GLB.
2. Requires the DH-73 schema, APPROVED_ENTRIES_ONLY, human_reviewed_complete, source-audio SHA-256, original model Git Blob SHA-1 and timeline metadata.
3. Requires the embedded original model Git Blob SHA-1 to match the pinned DH-57 model manifest.
4. Calls validateDH73Export to validate standard glTF weights animation channels, samplers, time accessors, morph-weight accessor ranges and finite [0,1] weights.
5. Loads the local GLB through Three.js GLTFLoader.
6. Calls the DH-59 scene adapter to verify runtime morph mesh names, target dictionaries and exact channel bindings against the pinned manifest.
7. Requires the local audio SHA-256 to equal the DH-73 sourceAudioSha256.
8. After browser decoding, requires the audio duration to match the DH-73 durationMs within 100 ms; mismatched or undecodable audio is paused, unloaded and its object URL revoked.

## Playback

- Uses THREE.AnimationMixer to play the standard glTF animation.
- Uses HTMLAudioElement.currentTime as the single time source.
- Play, pause, seek and ended events update the mixer from audio time.
- Pause freezes the applied facial timeline at the paused audio time; resume continues from the resumed audio clock.
- Displays current morph weights so the operator can confirm that the loaded mesh receives animation values.

## Privacy and limits

- User GLB and audio files stay in the browser; no upload, persistence, localStorage, backend or Supabase write.
- GLB input capped at 200 MB; audio capped at 50 MB.
- Three.js 0.180.0 is loaded from the free jsDelivr CDN; the local media files are not sent to the CDN.
- The original model hash in DH-73 extras records the source asset used by the exporter. DH-81 separately computes the exported GLB SHA-256; it does not claim the output file has the same hash as the source asset.
- Successful playback verifies animation loading and morph application, not natural singing lip-sync or audio/video recording synchronization.
- Real DH-56 mappings remain unapproved until genuine DH-39 singing/mixed samples are reviewed. No real user singing corpus is included in tests.
- iPhone Safari and production exported GLB playback remain REQUIRES TEST.

## Verification

The Playwright tests build synthetic fixtures and also export a test-only timeline into the actual pinned Dark Star GLB. Chromium loads the exported real-asset GLB through Three.js GLTFLoader/MeshoptDecoder, checks DH-59 face/teeth bindings, verifies a local WAV hash and decoded duration, seeks audio and confirms morph weights change at the corresponding audio time. The real asset and renderer are genuine; the timeline and approval envelope remain synthetic test data. A matching-hash WAV paired with a deliberately mismatched timeline duration must be rejected and unloaded. A separate 30-second looping playback regression checks DH-82 timing, and a pause/resume regression verifies that the facial timeline freezes and resumes with the audio clock. Synthetic fixtures do not approve production mappings.
