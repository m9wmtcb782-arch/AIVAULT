# DH-46 — AIVAULT Native Acoustic MLP

## Purpose
AIVAULT-authored, CPU-only, trainable frame-level phone classifier. It consumes acoustic feature frames produced by DH-42 and phone time intervals manually reviewed in DH-39. It does not download or use external models, pretrained weights, dictionaries, ONNX, CUDA, or paid services.

## Training
`trainDH46FromManifest(manifest, featureRecords, options)` validates the DH-39 manifest, requires approved samples with explicit consent and a training usage scope, verifies each DH-42 feature record against the sample's audio SHA-256, and trains a small context-window MLP (135 inputs → 32 tanh units → phone classes) using CPU backpropagation and softmax cross-entropy.

DH-42 frames must contain 40 Mel values plus RMS, spectral centroid, spectral flux, F0 and F0 confidence. Frame centers are labelled from reviewed DH-39 `unit.phone` intervals. No raw audio is uploaded or stored by this module.

## Inference
`inferDH46Frame(model, frame, previousFrame, nextFrame)` returns a ranked phone candidate list for one frame. Scores are model softmax outputs, not calibrated probabilities.

## Important limits
- This is a frame classifier, not ASR, CTC, forced alignment, phoneme segmentation, or end-to-end singing recognition.
- It requires caller-supplied DH-42 feature frames and reviewed DH-39 phone intervals.
- The checked-in corpus remains empty; no real model weights or production accuracy claims exist.
- A small synthetic test fixture proves code paths only, not acoustic recognition quality.
- Speaker IDs are not retained in model training provenance; speaker-independent evaluation remains NOT VERIFIED.
- Real corpus training, browser/iPhone performance, speech/singing generalization and numerical stability at production scale remain REQUIRES TEST.
