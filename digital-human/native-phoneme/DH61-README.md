# DH-61 — NMF Candidate to Singing Benchmark Prediction Adapter

DH-61 analyzes the two candidate stems emitted by DH-60 with the existing DH-42 CPU acoustic feature core. It can optionally wrap caller-supplied, source-hash-bound phone alignment into the prediction shape accepted by DH-54.

## API

\`buildDH61NmfBenchmarkPrediction(separation, { sampleId, alignment?, acoustic? })\`

When alignment is omitted, DH-61 emits acoustic feature evidence only. When supplied, the alignment must include the exact sample ID, original mixture SHA-256, method label, and ordered phone units. The returned \`benchmarkPrediction\` is shape-compatible with DH-54 but has NOT been evaluated.

## Important boundary

DH-61 does not transcribe lyrics or perform forced alignment. It carries supplied phone units only. Candidate-stem F0 and voiced-frame statistics are diagnostic; they do not prove source separation quality.

## Test

\`node --test digital-human/native-phoneme/dh61-nmf-benchmark-prediction-adapter.test.mjs\`

Synthetic tests cover schema, provenance, alignment gates and DH-54 prediction shape. Real singing data, independent gold evaluation and iPhone Safari remain REQUIRES TEST.
