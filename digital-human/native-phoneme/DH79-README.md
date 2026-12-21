# DH-79 — Canonical CTC checkpoint integrity

## Implemented
- Deterministic canonical JSON serialization of the trained DH-78 model and compatibility manifest.
- SHA-256 digest over the complete payload, excluding the digest field itself.
- Strict validation of model tensors, finite values, normalization, phone inventory, CTC blank layout, and model metadata.
- Binds the exact DH-49/DH-42/DH-45 46D feature pipeline: 40 Mel bins, Hann/STFT/log1p, 16 kHz, 25 ms frame, 10 ms hop, 512 FFT, F0 and Mel ranges, and feature-vector version.
- Verifies integrity before loading and optionally checks expected feature contract, phone inventory, and model version.
- Supplies verified model/audio hashes to the DH-76 CTC decoder; decoder options cannot override these identities.

## Checkpoint contents
Only model weights, normalization statistics, and model/feature/phone metadata are serialized. Source audio, speaker IDs, annotation records, and corpus samples are not embedded.

## Runtime and limits
Uses Web Crypto SHA-256 and TextEncoder; no network calls, paid services, or external storage. SHA-256 proves payload integrity against its included digest, not accuracy, rights, or trusted provenance. Loading detaches and deep-freezes model tensors so callers cannot mutate verified weights after load. The loader explicitly reports `trainingProvenanceVerified: false`; a positive `trainedEpochs` field is not independent proof of training. No real singing corpus or recognition accuracy is claimed. DH-76 decoding remains a candidate and requires human review; greedy spans are not forced alignment.


## API
- `serializeDh79Checkpoint(trainingResult, options)`
- `loadDh79Checkpoint(checkpoint, expected)`
- `predictDh79CtcPosteriors(features, loadedCheckpoint, sourceAudioSha256)`
- `decodeDh79Ctc(features, loadedCheckpoint, sourceAudioSha256, options)`

