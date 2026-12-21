# DH-65 — AIVAULT-owned CTC sequence core

## Purpose
Implements the mathematical CTC forward/backward objective, per-frame logit gradients, and a greedy CTC collapse decoder in plain JavaScript. It is a foundational sequence-learning component for a future AIVAULT-owned singing acoustic model.

## Input contract
- logits: [frames][classes] finite, unnormalized scores.
- labels: ordered phone IDs with no blank symbols.
- blankId: class index reserved for CTC blank.
- The phone inventory is caller-owned and must use the same order as the acoustic model.

## What it computes
- Stable log-softmax and log-sum-exp.
- Expanded blank/label state sequence.
- Forward dynamic programming and sequence log-likelihood.
- Backward dynamic programming and posterior class occupancy.
- Gradient of negative log-likelihood with respect to each frame logit.
- Greedy path collapse: repeated adjacent IDs merge and blank IDs are removed.

## What it does not do
- Does not train or update an acoustic network.
- Does not consume PCM or DH-42 Mel features directly.
- Does not produce a trained checkpoint or recognize real singing.
- Does not handle source separation, accompaniment, vibrato, melisma, tone decoding, or language-model search.

## Verification
Six Node tests cover finite loss, repeated-label blank requirements, invalid inputs, greedy collapse, finite-difference gradient agreement, and compute budgets. Tests use synthetic logits; real singing accuracy is not established.
