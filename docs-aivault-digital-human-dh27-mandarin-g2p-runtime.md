# DH-27 — Mandarin G2P Runtime and Pronunciation Override Layer

## Research basis
The official `kakaobrain/g2pM` project is Apache-2.0. Its published implementation is a one-layer bidirectional LSTM with two fully-connected layers, 477,228 parameters and an approximately 1.7 MB model. It returns tone-number pinyin and supports per-character output (`char_split=True`). The project reports 97.31% test accuracy on its own CPP benchmark; this is an upstream reported result, not an AIVAULT benchmark or a guarantee for lyrics, Taiwanese usage, singing or modern text.

Sources:
- https://github.com/kakaobrain/g2pM
- https://arxiv.org/abs/2004.03136
- https://github.com/GitYCC/g2pW (alternative BERT-based polyphone disambiguation; heavier route)

## Files
- `digital-human/mandarin-g2p-runtime.mjs`
- `tests/digital-human-mandarin-g2p-runtime.test.mjs`

## Implementation
- `createG2pMModelAdapter()` wraps a converted/injected model runtime with the upstream `char_split` and `tone` calling convention.
- `createMandarinG2pRuntime()` normalizes model output to one Unicode text unit per pinyin result, retaining tone digits.
- Phrase-level overrides take precedence over character-level overrides, which take precedence over model predictions.
- Model confidence is preserved only when actually supplied. Missing confidence is `null` and flagged for review; no confidence is fabricated.
- Unknown/malformed pronunciations and output-length mismatches fail closed rather than inventing readings.
- Output is directly compatible with DH-26's injected `g2p.convert(text)` interface.

## Critical boundary
This PR does NOT contain converted G2pM weights or a browser-ready neural inference engine. The upstream official package stores its dictionary, character map and NumPy checkpoint as Python pickle assets and implements NumPy BiLSTM inference. Those assets have not been imported, converted, hash-verified or executed in AIVAULT. The adapter is ready for a future verified JS/ONNX runtime; it is not itself a working G2P neural model.

## Next engineering task
Obtain the exact upstream model assets under Apache-2.0, inspect all package data and checksums, convert the 477k-parameter BiLSTM checkpoint to a portable format (or ONNX), then implement the forward/reverse LSTM and compare outputs against the official Python implementation over a fixed golden corpus. Only after parity tests should the model be marked `weightsVerified:true` and enabled in the browser.

## Cost, privacy and rollback
CPU-first adapter, no paid APIs, no CUDA, no cloud inference. No user text or audio is uploaded. No Supabase, secrets, agent roles, workflow files or existing UI changed. Close PR #184 or revert its commits to roll back.
