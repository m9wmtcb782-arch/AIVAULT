# DH-50 — CPU phone bigram sequence decoder

## Purpose
DH-50 adds a lightweight transition prior and Viterbi decoder to turn per-frame DH-48 phone probabilities into a more coherent phone sequence.

## Training
- Uses only the DH-48 speaker-disjoint training partition to estimate start and bigram transition probabilities.
- Uses Laplace smoothing to avoid zero-probability transitions.
- Keeps recording boundaries separate when counting transitions.
- Records training speakers and sample IDs for provenance.

## Inference
- Accepts a sequence of per-frame phone probability vectors from an acoustic model.
- Runs CPU Viterbi decoding and returns phone IDs, labels, and path log-score.
- Acoustic probabilities and transition prior remain separate components.

## Limitations
- This is a bigram sequence prior, not a neural sequence model or language model.
- It does not recognize audio by itself; DH-48 or another acoustic model must supply emissions.
- It does not model phone duration, tone transitions, singing ornaments, lyric timing, or visemes.
- Inherits DH-47 rights/consent declarations; independent review remains required.
- Synthetic tests do not establish real-world recognition accuracy.
