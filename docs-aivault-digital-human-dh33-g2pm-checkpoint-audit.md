# DH-33 — Official G2pM Checkpoint Shape Audit

## Purpose
Validate the converted checkpoint against the published G2pM architecture before attempting numerical parity.

## Architecture constraints
The official README describes embedding width 64, one bidirectional LSTM with hidden width 64, two fully connected layers with hidden width 64, 477,228 total parameters, and approximately 1.7 MB weights. The audit enforces the exact 13 state-dict tensor names and dimensions implied by that architecture:
- embedding [vocabulary, 64]
- each directional LSTM input/recurrent matrix [256, 64], biases [256]
- first FC [64, 128] and bias [64]
- final FC [classes, 64] and bias [classes]
- total parameter count exactly 477,228

The vocabulary and output-class sizes are read from the actual converted asset and must agree with their dictionaries. The audit does not assume the dimensions of those two dictionaries in advance.

## Output meaning
STRUCTURE_VALID means the converted file has the expected architecture and parameter count. It does NOT mean the model weights are authentic, numerically equivalent to the upstream model, accurate, or production-ready. weightsVerified and accuracyVerified intentionally remain false.

## Usage
node tools/digital-human/inspect_g2pm_checkpoint.mjs ./g2pm-assets.json

## Verification
Synthetic tests exercise architecture shape, parameter count and dictionary-index validation. Real upstream checkpoint inspection remains blocked until DH-31 downloads the four assets and DH-29 converts them.
