# DH-52 — Native CPU Harmonic Candidate Audit

DH-52 consumes the DH-51 HPSS result and produces a frame-level timeline of harmonic/percussive energy ratios plus contiguous harmonic-dominant regions.

## API

`analyzeDH52HarmonicCandidates(hpssResult, { frameMs?, hopMs?, harmonicShareThreshold?, minimumHarmonicRms?, minimumRunFrames? })`

The input must be a DH-51 result with matching Float32Array harmonic/percussive stems and a normalized source SHA-256. Defaults: 40 ms frame, 10 ms hop, 0.65 harmonic energy share, 0.008 harmonic RMS, 3 consecutive frames.

## Interpretation boundary

A candidate is only a harmonic-dominant region. Sustained instruments can satisfy the heuristic; singing may appear in both HPSS components. This is not voice activity detection, vocal isolation, speaker identification, ASR, pitch recognition or forced alignment. Scores are not calibrated probabilities.

## Guardrails

CPU-only; no pretrained model, paid API, CUDA, network access, upload, Supabase change or workflow change. Input is capped at 30 seconds and 5,000 frames. Synthetic tests do not validate real-song quality.


## Integration status

DH-51 HPSS is now a merged dependency on the DH-44 integration branch. This PR is retargeted to that branch so the existing native Node regression workflow can test the complete dependency chain. Merge only after CI passes on this exact head.
