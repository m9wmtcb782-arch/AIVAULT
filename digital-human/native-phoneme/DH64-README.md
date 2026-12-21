# DH-64 — AIVAULT-owned acoustic posterior runtime

## Purpose
DH-64 runs the existing DH-48 CPU frame MLP on DH-42 log-Mel frames and reproduces DH-49 temporal context at inference time. It verifies the DH-48 checkpoint SHA-256 and returns per-frame phone and Mandarin-tone posterior distributions. The phone posterior matrix is shaped for DH-63's forced-alignment input.

## Pipeline
1. Decode audio locally to mono PCM and compute its original-file SHA-256 in the browser.
2. Run DH-42 `analyzeSpectrum` to produce log-Mel frames.
3. Supply the exact DH-42/DH-49 training feature contract to DH-64.
4. Verify the DH-48 checkpoint digest and model tensor shapes.
5. Rebuild DH-49 context windows, run the DH-48 CPU MLP, and emit phone/tone posterior rows.
6. Use `runDh64SingingAlignment` to pass the posterior matrix into DH-63 with a supplied phoneme sequence and DH-51 duration model.
6. Pass `frameProbabilities`, `phoneInventory`, and source hash to DH-63 together with a compatible DH-51 duration model.

## Feature contract
DH-48 checkpoints currently store the model input dimension and normalization but do not embed the complete feature specification. The caller must therefore supply the original training values: base Mel bins, context radius, edge mode, frame length, hop length, and sample rate. DH-64 rejects obvious DH-42 mismatches and checks that the reconstructed context dimension equals the checkpoint input dimension. This is an explicit integration constraint, not proof that the supplied feature contract matches the training corpus.

## Model and ownership
- Reuses the AIVAULT-owned JavaScript DH-48 MLP and its trained checkpoint format.
- No external model weights, vendor inference service, paid API, or network access.
- This PR does not train the model or create a real singing corpus.
- The current DH-48 architecture is a small frame-wise baseline with separate phone and tone heads, not a singing-optimized acoustic model.

## Verification
Seven Node tests are authored across the runtime and pipeline test files. They cover checkpoint integrity, posterior normalization, context-window construction, feature/model mismatch rejection, CPU compute-budget rejection, and pipeline input contracts. Tests use a synthetic checkpoint and synthetic DH-42 feature frames. They do not establish real singing accuracy.

## Known limitations
- No raw PCM decoding is included in DH-64; DH-42 remains the feature extractor.
- No lyric transcription, G2P, source separation, accompaniment suppression, or singing-specific acoustic training.
- Frame posteriors can be unreliable for sustained vowels, vibrato, melisma, backing vocals, and accompaniment.
- DH-63's duration model must be trained on the same phoneme inventory and compatible frame hop.
- Human review remains mandatory until evaluation on a consented, speaker-disjoint singing corpus is complete.
