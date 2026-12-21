# DH-47 — CTC-trained CPU acoustic projection

DH-47 is the first trainable sequence-level acoustic model in the native DH pipeline.

## What it does
- Accepts DH-42 feature frames packaged with the DH-45 feature-set schema.
- Requires a valid DH-39 manifest, approved annotation, confirmed consent, and a declared training usage scope.
- Binds each feature set to the exact sample ID and source audio SHA-256.
- Uses the ordered annotation.units[].phone labels as a CTC target sequence.
- Standardizes input features and trains a single affine frame projection using DH-46 CTC loss gradients.
- Exposes greedy CTC inference that collapses repeated frame labels and blank symbols.

## Model shape
`[DH-42 feature dimension] -> affine projection -> [blank + phone classes]`

This is a linear frame projection trained with a sequence-level CTC objective. It is not a deep neural network, recurrent network, transformer, or singing-specific recognizer.

## CPU training
Pure JavaScript. No CUDA, GPU, paid API, external model weights, cloud inference, or network access.

## Example
```js
import { trainDH47CtcLinearModel, inferDH47CtcLinearModel } from './dh47-ctc-acoustic-trainer.mjs';

const model = trainDH47CtcLinearModel(validatedManifest, dh45FeatureSets, {
  epochs: 100, learningRate: 0.08, l2: 0.0001, gradientClip: 5
});
const decoded = inferDH47CtcLinearModel(model, oneDh45FeatureSet);
```

## Limits / NOT VERIFIED
- Synthetic fixtures only; no human speech or singing corpus has been trained or evaluated.
- No deep hidden layers, temporal convolution, recurrent layers, Adam optimizer, batching, checkpoint persistence, or beam search.
- The affine projection has no temporal context except what is already present in each DH-42 frame.
- No accompaniment separation, vibrato or melisma-specific treatment.
- Browser audio decoding and iPhone Safari integration are not included here.
- Accuracy and singing robustness are NOT VERIFIED.

## Test meaning
Unit tests verify objective integration, loss reduction on synthetic data, greedy decoding behavior, manifest consent gates, source provenance, and malformed-input rejection. They do not establish real-world phoneme recognition accuracy.