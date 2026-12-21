# DH-52 — Speaker-disjoint and vocal-range evaluation

DH-52 provides a reproducible evaluation harness. It does not train or run an acoustic model.

## Capabilities
- Validates DH-39 corpus manifests and uses only approved, consent-confirmed samples whose declared usage scope permits training/evaluation.
- Creates deterministic train/test partitions by pseudonymous speaker ID, never by random frame.
- Rejects one-speaker corpora and any train/test speaker overlap.
- Estimates configurable low/mid/high pitch bands from confident voiced F0 frames.
- Evaluates supplied held-out phone sequences with substitutions, insertions, deletions, phone error rate and exact-sequence rate.
- Reports aggregate metrics by held-out speaker and pitch band.
- Rejects predictions for training samples and duplicate sample results.

## Example
```js
const split = createDH52SpeakerDisjointSplit(manifest, {
  testFraction: 0.2,
  seed: 52
});
const report = evaluateDH52SpeakerAndRange(manifest, split, heldOutPredictions);
```

## NOT VERIFIED
- CI fixtures are synthetic and do not establish speaker generalization or singing accuracy.
- Pitch bands are configurable signal summaries, not voice-type or identity labels.
- The harness evaluates supplied predictions; it does not invoke DH-45/48/49 acoustic models.
- Real multi-speaker and cross-range validation requires a properly consented, approved corpus.
