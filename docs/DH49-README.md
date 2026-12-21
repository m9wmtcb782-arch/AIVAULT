# DH-49 — Mini-batch CTC training

DH-49 extends the DH-48 CPU tanh MLP trainer with deterministic mini-batch gradient accumulation and a decaying learning-rate schedule.

## Training path

`DH-42 feature frames -> DH-49 tanh MLP -> DH-46 CTC sequence loss -> averaged mini-batch gradients -> Adam`

## Added
- Configurable mini-batch size (1–256).
- Per-sequence CTC gradients accumulated and averaged before each Adam update.
- Deterministic per-epoch sample shuffling from an explicit seed.
- Exponential learning-rate decay with a minimum floor.
- Training metadata records batch counts, seed, schedule, loss history, and greedy/blank diagnostics.
- Retains DH-39 corpus consent/approval validation and exact sample ID + audio SHA-256 feature binding.
- Pure JavaScript CPU; no GPU, CUDA, paid APIs, or remote inference.

## Example
```js
const model = trainDH49CtcMlp(validManifest, featureSets, {
  epochs: 120,
  hiddenSize: 32,
  batchSize: 8,
  shuffleSeed: 17,
  learningRate: 0.003,
  lrDecay: 0.995,
  minLearningRate: 0.0001
});
```

## NOT VERIFIED
- Tests use synthetic fixtures only.
- No real human speech or singing corpus has been trained or evaluated.
- No accuracy, speaker generalization, singing robustness, or iPhone Safari performance claim.
- No beam search, recurrent/convolutional temporal model, source separation, vibrato or melisma handling.
