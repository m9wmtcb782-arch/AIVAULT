# DH-71 — CPU heuristic gap-candidate estimator

## Purpose
DH-71 consumes DH-42 spectrum frames and generates an AIVAULT-owned, CPU-only gap-candidate score for each frame. It supplies DH-70's `gapPosterior` input shape.

## Features used
- RMS energy
- Spectral flux
- Spectral centroid
- Voicing flag
- Adaptive low-noise estimate and RMS threshold

## Important status
The output is an **uncalibrated heuristic candidate score**, not a trained VAD and not a calibrated probability of silence. It does not recognize speech, lyrics, breath, or singing technique. It can mistake quiet phonemes/breath for gaps and miss silence under music accompaniment.

## Integration
`estimateDh71GapCandidates({ spectrum, sourceAudioSha256 })` accepts the DH-42 `analyzeSpectrum` result. Pass its `gapPosterior` to DH-70 only as a candidate signal and retain human review.

## Limits
- No raw audio decode, microphone capture, trained weights, ASR, or model inference.
- No backend, Supabase, paid API, or third-party weights.
- Six synthetic Node tests; real recordings, browser/iPhone and calibrated evaluation remain NOT VERIFIED.
