# DH-67 — DH-66 CPU CTC inference runtime

## Purpose
Loads a DH-66 checkpoint, verifies its SHA-256 envelope, rebuilds the exact DH-49 context feature window recorded in the checkpoint, computes frame logits from DH-42 Mel frames, and performs DH-65 greedy CTC decoding.

## Pipeline
DH-42 PCM features -> checkpoint-bound DH-49 context -> DH-66 CPU MLP -> CTC logits -> DH-65 greedy collapse -> human-reviewed phone candidate.

## Limitations
No audio decoding, training, language model, beam search, source separation, singing-specific robustness, word timing, or verified lyric transcription. A real trained DH-66 checkpoint and consented held-out singing evaluation are required. Synthetic test weights do not establish accuracy.
