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
4. Prepare a JSON input containing texts, tone and charSplit fields.
5. Generate Python reference output using tools/digital-human/run_g2pm_reference.py.
6. Compare using tools/digital-human/verify_g2pm_parity.mjs with the converted asset JSON and reference JSON.

The verifier reports the first differing output position for each failed case and exits non-zero if any mismatch exists.

## Verification boundaries
- The harness is added but cannot run until real pinned assets are downloaded and converted.
- No golden output is fabricated. The upstream README example is documented upstream output, not a locally generated AIVAULT parity result.
- Passing a small test set does not prove general accuracy. Expand the corpus to cover polyphones, non-Chinese text, digits, punctuation, tone on/off, and long contexts.
- weightsVerified remains false until exact artifacts and numerical parity are independently verified.

## Safety
No model files are committed. No audio/text is uploaded. No paid services, CUDA, Supabase, secrets, roles, Actions workflow changes or existing UI changes.
