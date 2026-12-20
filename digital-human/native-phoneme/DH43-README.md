# DH-43 — DH-40 Workbench Integration

DH-43 connects the local annotation workbench audio buffer to DH-41 timing review and DH-42 spectrum analysis.

## API
- mixAudioBufferToMono(AudioBuffer): averages channels into a new mono Float32Array.
- analyzeWorkbenchAudio(AudioBuffer, segments, options): runs both analysis engines and returns timing, spectrum, timeline, and summary.

## Mobile guard
Synchronous analysis is capped at 60 seconds by default to reduce the risk of freezing a mobile browser. The caller may lower the limit. Raising it is not recommended until Worker/chunked processing is implemented.

## Privacy and limits
- Decoded audio remains in browser memory; no upload, backend, or database.
- Channel averaging is not source separation.
- No phoneme recognition, ASR, lyrics recognition, singing classification, or trained model inference.
- Boundary suggestions remain unaccepted and require human review.
- Browser and iPhone Safari REQUIRES TEST.

## Test
node --test digital-human/native-phoneme/dh43-workbench-integration.test.mjs
