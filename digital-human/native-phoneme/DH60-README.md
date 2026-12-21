# DH-60 — Supervised CPU NMF Vocal-Candidate Separation Baseline

AIVAULT-owned CPU implementation of a supervised nonnegative matrix factorization (NMF) baseline. It learns separate nonnegative spectral dictionaries from rights-approved vocal-only and accompaniment-only training stems, then estimates complementary candidate stems from a local mono mixture.

## API

- \`trainDH60NmfDictionary(trainingPairs, options)\`
- \`separateDH60NmfCandidates(mixturePcm, model, options)\`

Each training pair must declare consent, reviewer approval, MODEL_TRAINING scope, rights basis/evidence reference, sample ID, original source hash, vocal stem hash and accompaniment stem hash. Duplicate source samples are rejected. No audio is uploaded.

## What it is / is not

This is a classical supervised spectral NMF baseline, not a neural model. It is a real signal-processing implementation but not a verified commercial-quality vocal separator. It uses magnitude masks and reuses mixture phase, so leakage and artifacts are expected. The result is deliberately named \`vocalsCandidate\`, not \`vocals\`.

## Resource limits

- 2–4 rights-approved training stem pairs, each no longer than 4 seconds.
- NFFT 256–2048; rank 1–4; training iterations 1–30.
- Inference audio no longer than 8 seconds; CPU iteration cap 50.
- Mono PCM, 8–48 kHz.

## Test

\`node --test digital-human/native-phoneme/dh60-supervised-nmf-vocal-candidate.test.mjs\`

Synthetic tests cover deterministic training, rights gates, provenance, model compatibility, complementary reconstruction and bounded inference. Real rights-cleared mixed-song benchmarks, source-leakage measurements, listening tests and iPhone Safari remain REQUIRES TEST.

No paid APIs, pretrained weights, CUDA, network inference, Supabase, deployment workflow, existing agent roles/functions or second-base changes.
