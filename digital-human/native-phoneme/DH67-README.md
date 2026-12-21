# DH-67 — AIVAULT-owned CPU CTC sequence trainer

## What it does
- Trains a small one-hidden-layer frame MLP with a blank-inclusive phone output head.
- Uses the DH-66 CTC forward-backward loss and logits gradient to update all network weights.
- Performs deterministic speaker-disjoint train/validation/test partitioning.
- Normalizes features using training speakers only.
- Evaluates CTC loss and greedy phone error rate separately on each split.
- Exposes frame logits and normalized posterior rows for the DH-65 decoder.

## Input corpus contract
Each recording is a separate object with:
- schemaVersion 1.0.0, sampleId, speakerId, sourceAudioSha256
- rightsGate PASSED_DECLARATIONS_ONLY and annotationGate APPROVED_HUMAN_SEQUENCE_ANNOTATION
- audioUploaded false and modelTraining false
- featureSpec { type: LOG_MEL, dimension }
- a stable phoneInventory
- frames: arrays of log-Mel vectors
- targetPhoneIds: human-reviewed phone sequence, excluding blank

At least three distinct speakers are required. Audio hashes cannot cross speaker identities. This only checks declarations and hash separation; it is not independent consent/legal verification.

## Limitations
This is a real CTC training implementation over the supplied sequence labels, but no actual user corpus is included or trained here. It does not transcribe lyrics automatically: it requires reviewed phone sequences. The architecture is a small CPU baseline, not a production singing model. Synthetic fixtures only establish code-path behavior, not recognition quality. Greedy phone error rate is not forced alignment.

No checkpoint export is included yet; a subsequent step must canonicalize model serialization and verify SHA-256 before DH-65 runtime integration.
