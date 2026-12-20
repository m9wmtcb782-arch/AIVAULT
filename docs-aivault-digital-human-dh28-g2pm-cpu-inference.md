# DH-28 — G2pM CPU BiLSTM Inference Core

## Scope
Implements the official G2pM inference path in plain JavaScript CPU code:
- character IDs plus BOS/EOS framing;
- forward and reverse LSTM passes;
- concatenated contextual states at polyphonic-character positions;
- two fully connected layers with ReLU between them;
- argmax class selection constrained to each character's CEDICT candidate list;
- optional per-character output and tone stripping.

The tensor names and gate equations follow the upstream `kakaobrain/g2pm` implementation. The upstream source uses PyTorch LSTM gate order i/f/g/o and its NumPy equations.

## Input contract
The caller supplies converted tensors as `{shape, data: Float32Array|Float64Array}` using upstream state-dict names, plus `charToIndex`, `pronunciationToClass`, `cedict`, and optional `specialTokens`.

This module does not download, unpickle, or trust remote artifacts. It requires converted local assets. Runtime validates tensor shapes, finite values, output class count, and model predictions against each character's candidate list.

## Verification boundary
Tests use deterministic synthetic tensors only. They verify the JavaScript forward/reverse inference path and validation, NOT official model accuracy or parity. Real upstream pickle files have not been safely converted, hashed in AIVAULT, or compared against official Python outputs. No model weights are bundled. Do not set `weightsSha256` or `weightsVerified` to a real/verified value until exact binary artifacts and converted tensors are checked.

## Upstream
- Official repository: https://github.com/kakaobrain/g2pm
- Pinned source revision: `170526efad0a3ef9b55a9ad4579f73218f9be06c`
- License: Apache-2.0
- Published model size: 1.7 MB; 477,228 parameters. Published 97.31% test accuracy is an upstream CPP benchmark only, not an AIVAULT result.

## Privacy and cost
CPU-only. No CUDA, paid API, cloud inference, audio/text upload, Supabase, secrets, roles, existing UI, or workflow changes.
