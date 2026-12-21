# DH-87 — Local CPU CTC training and inference CLI

## Purpose
DH-87 connects DH-86's exported sample arrays to the existing DH-65 CPU CTC trainer. It trains a checkpoint, verifies its SHA-256 envelope, and can run greedy phone-sequence inference on one sample.

## Requirements
- Node.js 22 or newer.
- The DH-65 trainer module in this directory.
- DH-86 sample JSON files; each file may contain the one-element array exported by the browser tool.
- No npm packages, GPU, network, API key, cloud service, or paid service.

## Train

```sh
node dh87-local-ctc-trainer.mjs train \
  --samples clip-01.json clip-02.json clip-03.json \
  --out singing-ctc-checkpoint.json \
  --epochs 5 --hidden-size 8 \
  --model-seed 6501 --split-seed 6501
```

The conservative defaults are 5 epochs and hidden size 8 to reduce CPU compute-budget failures on long clips. Increase them only after checking the trainer's compute budget. Model initialization seed and speaker-split seed are separate controls. The trainer requires at least three distinct speakers and non-empty train, validation, and test speaker partitions. DH-65 keeps singers disjoint across those partitions.

## Verify checkpoint

```sh
node dh87-local-ctc-trainer.mjs verify --checkpoint singing-ctc-checkpoint.json
```

## Infer phone sequence

```sh
node dh87-local-ctc-trainer.mjs infer \
  --checkpoint singing-ctc-checkpoint.json \
  --samples clip-01.json \
  --posteriors-out clip-01.posterior.json
```

The optional posterior export includes the CTC blank-inclusive matrix, phone-only posterior rows, phone inventory order, and 10 ms frame hop. It is a candidate input for a later alignment stage; blank removal does not create silence states or timestamps.

Inference returns a greedy CTC phone sequence. It does not return lyric text, phoneme timestamps, note alignment, or a lip-sync video.

## Safety
- Checkpoints are written locally; existing output files are not overwritten unless `--overwrite` is supplied.
- Output paths cannot replace input sample or checkpoint files.
- DH-65 validates sample IDs, source hashes, speaker separation, feature contract consistency, rights declarations, and human annotation gates before training.

## Limitations
Three singers is only the trainer's minimum split requirement, not a claim of statistical sufficiency. Synthetic/tiny-corpus loss is not recognition accuracy. Real multi-singer singing data, held-out singer evaluation, accompaniment robustness, melisma/vibrato handling, G2P/lexicon integration, timing alignment, and downstream digital-human lip-sync remain REQUIRES TEST.
