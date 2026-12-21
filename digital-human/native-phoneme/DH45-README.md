# DH-45 PCM integration

DH-45 now has a PCM composition layer over the existing DH-42 CPU spectrum extractor.

## Pipeline
- Input: decoded mono Float32Array/Float64Array PCM, sample rate, sample ID, and source audio SHA-256.
- DH-42: STFT, Mel bands, RMS, spectral centroid/flux, autocorrelation F0 and voicing estimate.
- Feature vector: Mel bands plus log-RMS, normalized centroid, flux, normalized F0, F0 confidence, and voiced flag.
- DH-39: reviewed time intervals map feature-frame center timestamps to phone labels.
- DH-45: CPU multiclass classifier trains and predicts frame-level phones.

## APIs
- `extractDH45FeaturesFromPcm(...)`
- `trainDH45FromPcmManifest(manifest, pcmSamples, options)`
- `inferDH45Pcm(model, input)`

PCM decoding is deliberately outside this module. Supply already-decoded mono PCM; no audio upload or persistence occurs.

## Limits
Synthetic tones in tests verify composition and metadata guards only. They are not human voice or singing recognition. The baseline remains linear; real corpus training, recording-held-out evaluation, singer-independent evaluation, accompaniment robustness, and iPhone Safari are NOT VERIFIED.
