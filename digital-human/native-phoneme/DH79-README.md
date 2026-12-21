# DH-79 — Canonical CTC checkpoint integrity

## Implemented
- Deterministic canonical JSON serialization of the trained DH-78 model and compatibility manifest.
- SHA-256 digest over the complete payload, excluding the digest field itself.
- Strict validation of model tensors, finite values, normalization, phone inventory, CTC blank layout, and model metadata.
- Binds the exact DH-49/DH-42/DH-45 46D feature pipeline: 40 Mel bins, Hann/STFT/log1p, 16 kHz, 25 ms frame, 10 ms hop, 512 FFT, F0 and Mel ranges, and feature-vector version.
- Verifies integrity before loading and optionally checks expected feature contract, phone inventory, and model version.
- Supplies verified model/audio hashes to the DH-76 CTC decoder; decoder options cannot override these identities.

## Checkpoint contents
Model weights, normalization statistics, model/feature/phone metadata, and a compact training-evidence record are serialized. The evidence binds training configuration, aggregate split counts, aggregate/per-phone metrics, training history, and a dataset-identity digest to the checkpoint digest. Raw speaker IDs, sample IDs, per-speaker metric keys, and per-sample hash maps are excluded from the portable checkpoint. Source audio, PCM, annotation records, and corpus samples are not embedded.

## Runtime and limits
Uses Web Crypto SHA-256 and TextEncoder; no network calls, paid services, or external storage. SHA-256 proves payload integrity against its included digest, not accuracy, rights, or trusted provenance. Loading detaches and deep-freezes model tensors so callers cannot mutate verified weights after load. The loader explicitly reports `trainingProvenanceVerified: false`; a positive `trainedEpochs` field is not independent proof of training. No real singing corpus or recognition accuracy is claimed. DH-76 decoding remains a candidate and requires human review; greedy spans are not forced alignment.


## API
- `serializeDh79Checkpoint(trainingResult, options)`
- `loadDh79Checkpoint(checkpoint, expected)`
- `predictDh79CtcPosteriors(features, loadedCheckpoint, sourceAudioSha256)`
- `decodeDh79Ctc(features, loadedCheckpoint, sourceAudioSha256, options)`


## Training evidence integrity
- The serializer computes a SHA-256 digest for the training-evidence record and includes it in the overall checkpoint payload digest.
- The evidence records separate model and split seeds, training hyperparameters, readiness policy, aggregate speaker/recording counts per partition, aggregate PER/CTC-loss and per-phone confusion metrics, and a digest of dataset/split identity. Per-singer metrics and raw split membership identifiers remain local to the training session and are not exported.
- The loader verifies both the evidence digest and complete payload digest before exposing the checkpoint.
- Status remains explicit: `trainingEvidenceIntegrityVerified: true` means the included evidence was not altered relative to the checkpoint digest; `evaluationVerified: false`, `corpusVerified: false`, and `trainingProvenanceVerified: false` remain false. An included metric is not an independently audited metric, and a hash does not prove data authenticity.

## Checkpoint creation gate
Checkpoint serialization now rejects any result unless DH-78 explicitly reports experimental training completed, the speaker-diversity readiness gate passed, validation selected a best epoch, and train/validation/test partitions all include aggregate and per-singer metrics plus sample/audio-hash provenance. A blocked result or a result without held-out evaluation cannot be serialized. This verifies that the expected evidence fields exist and are hash-bound; it does not independently prove corpus authenticity, evaluation correctness, or generalization.


## Export privacy boundary
- Checkpoint serialization deliberately strips literal sampleId and speakerId values from all exported evidence.
- Per-speaker metrics remain available in the local training result but are omitted from the portable checkpoint. Aggregate partition counts and per-phone metrics are retained.
- The dataset identity digest is an integrity/reference digest, not anonymization or proof of consent. Audio hashes may still be linkable metadata and should be handled as sensitive dataset evidence.
- Regression tests assert that distinctive fixture speaker/sample IDs do not occur anywhere in the serialized package.
