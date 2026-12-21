# DH-46 — AIVAULT Native CPU Acoustic Neural Core

## Purpose
DH-46 is the first AIVAULT-owned trainable neural model that maps DH-42 acoustic feature frames to manually annotated phone labels. It is separate from DH-44's text-context pronunciation model.

## Pipeline
1. DH-39 supplies approved recordings and reviewed time-aligned phone labels.
2. DH-42 supplies locally computed Mel, RMS, spectral centroid/flux, and F0 descriptors.
3. DH-46 builds context windows and trains a one-hidden-layer tanh MLP with softmax output using deterministic CPU SGD.
4. The model predicts a phone label for each acoustic frame.

## Training input
Each sample must contain:
- Valid DH-39 metadata, approved annotation, reviewer provenance, explicit consent and a usage scope containing \`training\`.
- \`acoustic.sampleRate\` and \`acoustic.frames\` from DH-42.
- Each DH-42 frame must include \`centerMs\`, a fixed-size \`mel\` array, and optional scalar features.
- Annotation units must have phone labels and valid start/end times.

The compiler verifies the feature-to-recording hash binding, sample rate, and duration before training. The hash is provenance binding, not proof that a caller did not mislabel the feature object. It then assigns a frame's center time to the reviewed annotation interval containing it. Frames outside labelled intervals are skipped. Overlapping labels are rejected.

## Model
- CPU-only JavaScript; no external dependencies, pretrained weights, GPU, network or paid service.
- Input: context window of DH-42 Mel and scalar acoustic descriptors.
- Hidden layer: tanh MLP.
- Output: softmax over the phone labels present in the training corpus.
- Deterministic seeded initialization and shuffling.
- JSON-serializable weights and normalization statistics, with model-shape and finite-weight checks at inference.

## Limits
- This is a small supervised acoustic classifier, not yet a CTC/streaming recognizer or forced aligner.
- It only recognizes phone classes present in its own labelled training data.
- It needs real, rights-cleared recordings and carefully aligned labels.
- Softmax confidence is not calibrated.
- The trainer reports in-sample training loss only; it does not create a speaker-disjoint validation/test split or report generalization accuracy.
- Synthetic fixtures verify implementation mechanics only; they are not an accuracy claim.
- Training has a bounded CPU operation budget; larger corpora must be trained in controlled batches or a later optimizer pipeline.
- Browser/iPhone performance and real-corpus accuracy remain REQUIRES TEST.
