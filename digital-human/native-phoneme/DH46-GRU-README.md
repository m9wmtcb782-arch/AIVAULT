# DH-46 — Native CPU Bidirectional GRU Runtime

## Scope
DH-46 adds an inference-only, pure JavaScript CPU runtime for a bidirectional GRU frame classifier. It consumes acoustic feature sequences compatible with DH-45's 46-dimensional frame representation. The runtime does not train weights and does not bundle production-trained weights.

## API
`inferDH46Sequence(model, featureFrames, options)` validates caller-supplied model tensors, runs forward and backward GRU passes, concatenates both hidden states, and applies a frame-level softmax classifier. Low-confidence frames are marked unresolved.

## Tensor contract
- Input frame: `model.inputSize` finite numbers (DH-45 baseline uses 46).
- Each direction has input kernel `[3H, D]`, recurrent kernel `[3H, H]`, input bias `[3H]`, recurrent bias `[3H]`.
- Gate order: update (z), reset (r), candidate (n).
- Output kernel `[classes, 2H]`, output bias `[classes]`.
- Normalization mean/scale each have `[D]`; scales must be positive.
- GRU update: `h_t = z_t * h_(t-1) + (1-z_t) * n_t`.

## Limits
- Inference only; no training algorithm, dataset, or real trained weights are included.
- Bidirectional processing requires the full sequence and is not zero-latency streaming.
- Frame labels are not transcript decoding, CTC, or forced alignment.
- Synthetic fixtures validate tensor math and guards, not Mandarin or singing accuracy.
- Mandarin tone, singing, accompaniment, vibrato, melisma, and iPhone Safari performance remain REQUIRES TEST.
- No network, paid API, CUDA, upload, or persistence.

## Test
`node --test digital-human/native-phoneme/dh46-bidirectional-gru-runtime.test.mjs`


## Mainline hardening
- Optional timestamps must be finite, non-negative, and strictly increasing.
- Bidirectional recurrence uses future frames and is not zero-latency streaming.
- No trained weights are bundled; caller-supplied weights are not treated as verified by default.