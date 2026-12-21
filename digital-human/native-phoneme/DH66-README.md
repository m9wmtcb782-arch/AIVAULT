# DH-66 — AIVAULT-owned CPU CTC trainer

## Purpose
Trains a compact frame-wise MLP using the DH-65 CTC loss and gradients. Training labels are ordered phone sequences; per-frame phoneme boundaries are not required. The model emits phone logits plus a CTC blank class.

## Sample contract
Each reviewed sequence sample contains a pseudonymous speaker ID, source-audio SHA-256, declaration-based rights gate, approved human sequence annotation gate, one consistent DH-49 context feature specification, frame feature vectors, a phone inventory, and ordered phone IDs.

## Training
- Deterministic speaker-disjoint train/validation/test partition.
- Normalization statistics calculated from training speakers only.
- CPU MLP forward pass and backpropagation through CTC logits gradients.
- Sequence-level CTC loss and held-out partition metrics.
- SHA-256 checkpoint envelope helper.

## Limitations
This is a small frame-wise MLP, not a recurrent/attention singing model. No real singing dataset or trained production checkpoint is bundled. No frame-level phone timing is needed, but labels still require human-reviewed sequence transcripts. Synthetic tests do not establish accuracy. Rights declarations are not independent legal verification.
