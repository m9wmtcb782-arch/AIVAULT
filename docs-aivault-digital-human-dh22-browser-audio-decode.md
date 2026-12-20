# DH-22 — Browser Audio Decode and CPU PCM Conversion

## Purpose
Decode a user-provided audio Blob/File in the browser using the native Web Audio API, then convert decoded channels into bounded normalized mono PCM for DH-21. No audio upload or persistent storage is performed.

## API
```js
import { decodeAudioBlobToMonoPcm } from './digital-human/browser-audio-decode.mjs';
const result = await decodeAudioBlobToMonoPcm(file, {
  targetSampleRate: 16000,
  signal: abortController.signal
});
// result.pcm and result.sampleRate can be passed to analyzePcmAudio().
```

## Limits
- Compressed input: 1 byte to 40 MB.
- Decoded duration: maximum 300 seconds.
- Source sample rate: 8–192 kHz.
- Source channels: 1–8.
- Target sample rate: 8–48 kHz.
- Output PCM: maximum 4,800,000 samples.
- CPU resampler: bounded windowed-sinc interpolation; direct copy when rates match.
- AudioContext is closed in a finally block.

## Files
- `digital-human/browser-audio-decode.mjs`
- `tests/digital-human-browser-audio-decode.test.mjs`

## Verification
Synthetic Node tests are authored for direct copy, stereo downmix, resampling, sine-wave frequency preservation, input limits, invalid samples and AudioContext cleanup. Tests have NOT been executed. Actual Safari/iPhone format support remains REQUIRES TEST.

## Explicit boundaries
- Browser Web Audio decoder support varies by browser and codec. This does not guarantee MP3/M4A/AAC/FLAC/OGG support on every device.
- Does not implement a custom MP3/AAC/FLAC codec.
- No microphone capture, ASR, phoneme recognition, forced alignment, source separation or singing transcription.
- Does not perform speaker identification or facial animation.
- Audio bytes are only read in memory; no network upload or persistent storage.

## Rollback
Close PR #179 or revert its commits. No main branch, Supabase, secrets, agent roles, GitHub Actions workflows or existing UI are modified.
