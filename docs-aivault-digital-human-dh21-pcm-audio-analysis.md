# DH-21 — CPU PCM Audio Analysis

## Purpose
Analyze caller-supplied, already-decoded mono PCM samples without a paid API, CUDA or external model. Produces deterministic frame timing, RMS energy, peak amplitude, zero-crossing rate and a bounded autocorrelation pitch estimate.

## API
```js
import { analyzePcmAudio } from './digital-human/pcm-audio-analysis.mjs';
const analysis = analyzePcmAudio({
  pcm: normalizedFloat32Array,
  sampleRate: 16000
}, { frameSize: 1024, hopSize: 256 });
```

Input must be Float32Array/Float64Array normalized to [-1, 1], mono, 8–192 kHz, at most 14,400,000 samples. Frame size is a power of two from 256 to 8192; hop is 64 through frameSize. Output includes per-frame timestamps, RMS, peak, zero-crossing rate, optional pitch and voicing confidence.

## Files
- `digital-human/pcm-audio-analysis.mjs`
- `tests/digital-human-pcm-audio-analysis.test.mjs`

## Verification
Synthetic Node tests are authored for silence, sine-wave pitch, frame metrics, invalid samples and parameter bounds. Tests have NOT been executed in this environment.

## Explicit boundaries
- This module does not decode WAV/MP3/M4A/WebM or access a microphone. Caller must provide decoded mono PCM.
- It does not perform ASR, phoneme recognition or forced alignment. DH-20 still requires externally timestamped phonemes.
- Pitch is an autocorrelation approximation, not a guaranteed fundamental-frequency tracker. Harmonics, noisy audio, polyphonic music and singing may confuse it.
- No spectral formants, source separation, language detection, emotion, speaker identity or facial movement is inferred.
- Does not claim production lip-sync or singing alignment quality.

## Rollback
Close PR #178 or revert its commits. No main branch, Supabase, secrets, agent roles, GitHub Actions workflows or existing UI are changed.
