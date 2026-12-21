# DH-49 — Temporal-context phoneme model

## Purpose
DH-49 extends the AIVAULT-owned DH-48 CPU baseline by presenting a centered window of adjacent log-Mel frames to the existing trainable classifier. The default context window is five frames (previous two, current, next two).

## Architecture
- Input: concatenated DH-47/DH-42 log-Mel frames.
- Context: odd window of 3–9 frames; edge frames are replicated at sequence boundaries.
- Classifier: DH-48 one-hidden-layer ReLU MLP with separate phone and Mandarin tone heads.
- Runtime: pure JavaScript CPU; no third-party weights, paid APIs, network calls, or CUDA requirement.
- Inference: frame-wise phone/tone outputs with local temporal acoustic context.

## Data controls
- Reuses DH-48 validation and speaker-disjoint train/validation/test splitting.
- Requires strictly increasing frame timestamps when timestamps are supplied.
- Preserves source audio hashes, speaker IDs, phone targets, and approval/rights declarations.
- The model reports held-out metrics using the DH-48 evaluator.

## Limitations
- This is a fixed-window context MLP, not an RNN, LSTM, Transformer, CTC decoder, HMM, or Viterbi sequence decoder.
- It does not enforce legal phoneme transitions or decode a complete phoneme sequence.
- Context frames are acoustic context only; no forced alignment or lyric recognition is implemented.
- Synthetic fixtures verify software behavior only and do not establish speech or singing recognition accuracy.
- DH-47 rights/consent flags are declarations and require independent legal and provenance review.
- No real corpus, deployment, upload, backend, Supabase, agent-role, or GitHub Actions workflow changes are included.

## API
- `buildTemporalContextSamples(compiledSamples, options)`
- `trainTemporalContextModel(compiledSamples, options)`
- `predictTemporalSequence(featureFrames, model)`

## Validation
Node tests are authored for context construction, edge padding, timestamp validation, training integration, and inference shape. Local execution, real-corpus evaluation, browser/iPhone testing, and performance benchmarking remain REQUIRES TEST.
