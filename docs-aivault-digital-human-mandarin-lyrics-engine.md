# AIVAULT Mandarin Lyrics Alignment Engine

## Data path

1. `alignAudioFile()` accepts a local browser `Blob/File`; Web Audio decodes it without upload or persistent storage.
2. `browser-audio-decode.mjs` downmixes to mono and resamples to 16 kHz using bounded windowed-sinc CPU resampling.
3. The pinned G2pM CPU BiLSTM maps Mandarin text to tone-number pinyin. Explicit phrase/character overrides are applied before validating model output so a reviewed override can rescue an unknown character.
4. The pinned Charsiu ONNX model runs with ONNX Runtime Web WASM CPU and returns raw 210-class frame logits.
5. The pinyin sequence is converted to Charsiu phones and passed to the existing CPU DTW/Viterbi forced aligner.
6. Results include phone/character timing estimates, model/audio provenance fields, and a review-required status.

## Pinned artifacts

- G2pM: `kakaobrain/g2pm`, revision `170526efad0a3ef9b55a9ad4579f73218f9be06c`, Apache-2.0. Actual pinned checkpoint: 5,398-character embedding, hidden size 32, 876 pronunciation classes, 401,548 parameters. The upstream README's 477,228 parameter count differs from this checkpoint; the discrepancy is preserved in the audit metadata.
- Charsiu Mandarin tiny ONNX: `mnaoizyyy/charsiu-js-models`, revision `032b596a7a1928ff7284c90d41e8d11d2caeaeea`, MIT with attribution. File SHA-256: `9576125f4d11af4239185502b695ed09629b7825b0115dfe1f2dcf222194c35d`. Model output has 210 classes. The upstream JSON vocabulary has 212 entries, but trailing `<s>` and `</s>` are not model output classes and are excluded from the runtime phone table.

## Verification

- G2pM CPU runtime matched the pinned Python implementation on all 933 lines of the upstream test corpus plus 3 README modes (936 cases, zero mismatches) under NumPy 1.26.4 and 2.3.5.
- Charsiu artifact SHA-256 was independently checked after download. Python ONNX Runtime CPU inference passed.
- ONNX Runtime Web 1.31.1 WASM CPU inference passed in Node: 1-second input produced 98 frames × 210 labels (20,580 logits).
- The composed engine has Node integration tests for converted G2pM assets, Charsiu frame logits, DTW, local Blob decoding, and resource release.
- A real-artifact smoke loaded official G2pM assets and the pinned Charsiu ONNX model together. G2pM returned `ni3, hao3` for `你好`; a synthetic sine wave was correctly rejected as insufficient speech frames. This is a non-speech guard test, not singing validation.

## Verification boundaries

- `weightsVerified=false` remains intentional; the parity report is not converted into a stronger weight attestation.
- Singing accuracy, real song alignment, noisy audio, accents, browser Safari, and iPhone execution are NOT VERIFIED.
- The forced alignment result remains `FORCED_ALIGNMENT_ESTIMATE_REQUIRES_REVIEW`; it is not a certified transcript or a guarantee of exact lip synchronization.
- CPU-first; no CUDA requirement, paid API, audio upload, or cloud inference is introduced.
