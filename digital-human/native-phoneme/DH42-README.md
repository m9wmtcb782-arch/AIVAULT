# DH-42 — CPU Spectrum and Acoustic Feature Core

Status: deterministic signal-processing core; not a trained recognition model.

## Implemented
- Radix-2 Cooley–Tukey FFT.
- Hann-windowed STFT.
- Triangular Mel filterbank with log1p compression.
- Spectral centroid and positive spectral flux.
- Normalized-autocorrelation F0 estimate with confidence/voicing gate.
- Fixed-shape Mel vectors as a future model-input contract.
- JavaScript CPU only; no CUDA, paid API, network, or external model weights.

## API
analyzeSpectrum(pcm, options) accepts mono Float32Array/Float64Array PCM and sampleRate. Defaults: 25 ms frame, 10 ms hop, 40 Mel bins, F0 search 65–500 Hz. FFT starts at 1024 and automatically grows to the next power of two when the selected sample rate requires a larger frame.

## Limits
- F0 autocorrelation may make octave errors, track accompaniment, or fail on breathy/noisy/polyphonic audio.
- Mel vectors are signal features, not phoneme logits or trained embeddings.
- No Mandarin, lyric, word, phoneme, singing-technique recognition, or speech/singing classifier.
- No real voice/music corpus evaluated; synthetic tests do not establish production accuracy.
- Browser/iPhone integration REQUIRES TEST.

## Test
node --test digital-human/native-phoneme/dh42-cpu-spectrum-core.test.mjs
