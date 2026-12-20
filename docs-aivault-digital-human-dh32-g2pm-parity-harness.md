# DH-32 — Official G2pM Differential Parity Harness

## Purpose
A reproducible local, offline comparison between the official upstream Python package and AIVAULT JavaScript CPU inference.

## Exact upstream
- Repository: https://github.com/kakaobrain/g2pm
- Revision: 170526efad0a3ef9b55a9ad4579f73218f9be06c
- License: Apache-2.0
- The official source implements one-layer BiLSTM, two FC layers, BOS/EOS framing, character dictionary lookup and contextual polyphone classification.

## Workflow
1. Download the four pinned assets with DH-31.
2. Convert them locally using DH-29.
3. Place official g2pM.py from the same pinned revision alongside the downloaded assets.
4. Generate official reference output using tools/digital-human/run_g2pm_reference.py. Input supports per-case tone and charSplit options.
5. Compare AIVAULT using tools/digital-human/verify_g2pm_parity.mjs with the converted asset JSON and reference JSON.

The repository includes a three-mode golden fixture copied from the official README example: tone on/off and charSplit on/off. This is an upstream-documented example, not a locally executed parity result. The verifier reports first differing positions and exits non-zero for any mismatch.

## Verification boundaries
- The harness is added but cannot run until real pinned assets are downloaded and converted.
- No numerical parity result, real inference accuracy, or browser/iPhone result is claimed.
- Passing a small test set does not prove general accuracy. Expand the corpus to cover additional polyphones, Traditional Chinese, Taiwan Mandarin, non-Chinese text, digits, punctuation, tone on/off, and long contexts.
- weightsVerified remains false until exact artifacts and numerical parity are independently verified.

## Safety
No model files are committed. No audio/text is uploaded. No paid services, CUDA, Supabase, secrets, roles, Actions workflow changes or existing UI changes.
