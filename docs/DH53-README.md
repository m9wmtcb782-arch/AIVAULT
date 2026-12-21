# DH-53 — CPU harmonic/percussive audio preprocessor

DH-53 introduces a deterministic, pure-JavaScript CPU implementation of harmonic/percussive source separation (HPSS).

## What it does
- Computes mono PCM STFT frames using an in-repository radix-2 FFT.
- Estimates harmonic persistence with a temporal median filter.
- Estimates percussive concentration with a frequency-axis median filter.
- Builds complementary soft masks and reconstructs harmonic and percussive PCM stems with overlap-add.
- Reports reconstruction residual and spectral energy diagnostics.
- Enforces sample-rate, FFT, hop, kernel, sample-value, duration and frame-count limits.

## API
```js
const result = separateHarmonicPercussiveCpu(monoPcm, {
  sampleRate: 16000,
  nfft: 1024,
  hopSize: 256
});
const harmonicLikePcm = result.harmonic;
const transientLikePcm = result.percussive;
```

## Important distinction
HPSS is not vocal/accompaniment separation. A sustained guitar, piano or synthesizer can remain in the harmonic stem; consonant attacks and percussion can enter the percussive stem. It does not identify a singer, remove accompaniment, use stereo center information, or perform source-specific neural separation.

## Limits / NOT VERIFIED
- Tests use synthetic tones and impulses only.
- No human singing or commercial music corpus has been evaluated.
- No real-time streaming, long-form chunk overlap, GPU acceleration, stereo separation or mobile Safari performance test.
- Output is a signal-processing decomposition, not a vocal stem.
- No external model, paid API, network inference or GPU is used.
