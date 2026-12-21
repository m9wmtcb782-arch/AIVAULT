# DH-48A — AIVAULT Native CTC Core

AIVAULT-authored, pure JavaScript CPU reference implementation of core Connectionist Temporal Classification (CTC) primitives.

## Implemented
- Greedy CTC collapse (merge consecutive repeats, then remove blank).
- Stable log-space forward dynamic programming for CTC target probability.
- Stable log-space backward dynamic programming.
- Per-frame state posterior and derivative of negative log-likelihood with respect to input logits.
- Input validation, including repeated-target minimum-frame constraints.
- Finite-difference gradient test.

## API
- `collapseDH48CTCGreedy(frameLogits, blankIndex = 0)`
- `computeDH48CTCLoss(frameLogits, target, { blankIndex = 0 })`

Logits are a rectangular array indexed as `[time][class]`. Target labels are integer class IDs and must not contain the blank class.

## Scope boundary
This is an objective/decoder primitive, not a complete recognizer. It does not include an acoustic encoder, optimizer, minibatching, data loader, trained weights, pronunciation lexicon, or forced alignment UI. It is not yet connected to DH-46 acoustic model training. No official pretrained weights, ONNX, CUDA, external API, or paid service are used.

Synthetic unit tests can verify algorithm mechanics only. Accuracy on real Mandarin speech, singing, dialects, speakers, and noisy recordings remains **NOT VERIFIED**.
