# DH-48B — AIVAULT Native CTC Acoustic Training

DH-48B adds sequence-level CTC fine-tuning to the AIVAULT-native DH-46 CPU MLP.

## Implemented
- Initialize a CTC output layer from a DH-46 acoustic MLP, adding an explicit blank class.
- Build 135-dimensional context windows from DH-42 feature frames (40 Mel bins + five scalar features across previous/current/next frames).
- Use approved, consent-confirmed DH-39 phone sequences as CTC targets.
- Verify each DH-42 feature record against the source audio SHA-256 in DH-39.
- Compute CTC forward/backward gradients and backpropagate through the DH-46 MLP.
- Clip sequence gradient norm and train on CPU.
- Export frame-level class emissions including blank.

## API
- `trainDH48CTCFromManifest(manifest, featureRecords, dh46Model, options)`
- `inferDH48CTCFrame(model, currentFeatureVector, previousFeatureVector, nextFeatureVector)`

Each feature vector is 45 values (40 Mel bins + five scalars). Inference accepts current, optional previous, and optional next feature vectors; missing neighbors are zero-filled. Training constructs the same 135-value context window automatically.

## Boundaries
This is a small CPU reference trainer, not an optimized production trainer. It requires real DH-39 reviewed annotations and hash-matched DH-42 features supplied by the caller. No corpus is bundled. It does not include dataset-scale batching, streaming decoding, language model, speaker adaptation, or forced alignment. Synthetic fixtures verify code paths only.

No official pretrained weights, ONNX, CUDA, external APIs, paid services, or Supabase changes are used. Real Mandarin speech and singing recognition accuracy remains **NOT VERIFIED**. Evaluation must split by utterance/speaker to avoid leakage; speaker-independent performance is not claimed.
