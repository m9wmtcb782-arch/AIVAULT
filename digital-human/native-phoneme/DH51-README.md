# DH-51 — Native CPU HPSS Prototype

DH-51 implements median-filter harmonic/percussive source separation (HPSS) on mono PCM using a CPU radix-2 FFT, magnitude spectrogram, horizontal/vertical median filters, complementary soft masks and overlap-add inverse STFT.

## API
`separateDH51Hpss(pcm, { sampleRate, sourceAudioSha256, nfft?, hopSize?, timeMedian?, frequencyMedian? })`

Returns Float32Array harmonic and percussive components, provenance, mask/energy diagnostics and reconstruction error.

## What it does not do
HPSS is not vocal/instrumental separation. Harmonic output may include sustained instruments and singing. Percussive output may include consonants, drums and transient instruments. It does not identify human voice, isolate a singer, transcribe lyrics or separate speakers.

## Guardrails
- Mono Float32Array/Float64Array only.
- 8–96 kHz, maximum 30 seconds per invocation.
- FFT size 256–4096; median windows odd 3–31.
- Caller must supply the exact source audio SHA-256.
- CPU-only; no pretrained weights, paid APIs, CUDA or network access.

## Validation
Synthetic deterministic tests cover finite outputs, provenance, invalid inputs and reconstruction. Real rights-cleared mixed-song tests, source leakage, perceptual quality and iPhone performance remain REQUIRES TEST.
