# DH-50 — CPU CTC prefix beam search

DH-50 adds a generic CTC prefix beam search decoder for frame-level acoustic logits.

## Features
- Prefix probability tracking with separate blank/non-blank log probabilities.
- Stable log-sum-exp accumulation.
- Correct handling of repeated labels, including repeats separated by blank.
- Configurable beam width and top-K hypotheses.
- Deterministic tie ordering.
- Optional class-index to phone-label mapping.
- Pure JavaScript CPU; independent from a specific acoustic model.

## Example
```js
const candidates = decodeCtcPrefixBeamSearch(frameLogits, {
  blankIndex: 0,
  beamWidth: 16,
  topK: 5,
  labels: ["<blank>", "n", "i3"]
});
```

## NOT VERIFIED
- This is a decoder, not an acoustic model.
- No real speech or singing dataset evaluated.
- No language model, pronunciation lexicon, singing-specific duration model, accompaniment separation, or iPhone Safari benchmark.
- Candidate ranking quality on real-world audio is NOT VERIFIED.
