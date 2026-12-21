# DH-49 — Temporal context for the AIVAULT phoneme baseline

## Purpose
DH-49 converts DH-47 compiled log-Mel frames into fixed-width temporal windows for the DH-48 CPU trainer. Each target remains attached to the center frame; neighboring features provide local acoustic context.

## Design
- Pure JavaScript, CPU-only preprocessing.
- Configurable context radius from 1 to 10 frames; default radius 3 (7 frames).
- Replicate or zero padding at clip edges.
- Strictly increasing frame timestamps and fixed feature dimensions.
- Windows are built independently per recording and never cross recording boundaries.
- Output feature dimension is base Mel dimension multiplied by context frame count; compatible with DH-48's dimension-based input.

## Limitations
- This is contextual feature preparation, not a recurrent network, Transformer, HMM, sequence decoder, ASR, singing recognizer, or forced aligner.
- No new model weights are trained by this compiler alone.
- It inherits DH-47 rights/consent declarations; those are not independent legal verification.
- Synthetic unit tests do not establish recognition accuracy.
- Real corpus training and evaluation, browser/iPhone performance, and end-to-end audio testing remain REQUIRES TEST.
