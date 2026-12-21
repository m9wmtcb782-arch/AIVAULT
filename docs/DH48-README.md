# DH-48 — Native CPU CTC acoustic MLP

DH-48 extends the DH-47 affine CTC baseline with a one-hidden-layer tanh MLP and Adam optimizer.

## Architecture
`DH-42 feature vector -> standardization -> tanh hidden layer -> blank/phone logits -> DH-46 CTC objective`

## Training safeguards
- Requires DH-39 manifest validation.
- Uses only approved samples with confirmed consent and a training usage scope.
- Binds feature sets to sample ID and exact source audio SHA-256.
- Uses ordered phone sequence labels; it does not synthesize frame-level phone labels.
- Exposes loss history, blank-frame ratio, and greedy sequence exact-match diagnostics.

## CPU implementation
Pure JavaScript CPU forward pass and backpropagation with Adam, bias correction, global gradient clipping, and L2 regularization. No CUDA, GPU, paid API, remote model, or external pretrained weights.

## Example
```js
import { trainDH48CtcMlp, inferDH48CtcMlp } from './dh48-ctc-mlp-acoustic-model.mjs';
const model = trainDH48CtcMlp(validManifest, dh45FeatureSets, {
  epochs: 120, hiddenSize: 32, learningRate: 0.003
});
const result = inferDH48CtcMlp(model, oneFeatureSet);
```

## Limits / NOT VERIFIED
- One hidden tanh layer only; not a transformer or production ASR.
- Synthetic test fixtures only. No human speech or singing corpus has been trained/evaluated.
- No recurrent or convolutional temporal context, mini-batch training, beam search, source separation, vibrato/melisma treatment.
- Real-world accuracy, singing robustness, speaker generalization, and iPhone Safari performance are NOT VERIFIED.

## Test interpretation
Tests validate numerical/software behavior and data provenance only. They do not establish phoneme recognition accuracy.