# DH-51 — AIVAULT CPU phone-duration model

## Purpose
DH-51 estimates phone duration distributions from approved frame labels and adds a semi-Markov Viterbi decoder. It complements DH-50 transition probabilities and DH-48 frame-level acoustic emissions.

## Training
- Uses only the speaker-disjoint training partition from DH-48.
- Groups contiguous same-phone frames within each recording into duration observations.
- Splits runs when timestamps contain gaps, avoiding false continuity across unlabeled regions.
- Fits per-phone log-normal duration statistics with a variance floor and an explicit unseen-phone fallback.
- Stores speaker and sample provenance.

## Decoding
- Accepts per-frame phone probability vectors from DH-48.
- Combines acoustic emission log-probabilities, DH-50 start/transition probabilities, and DH-51 duration likelihoods.
- Uses semi-Markov Viterbi to return non-overlapping contiguous phone segments with frame and millisecond boundaries.
- Exposes transition and duration weights for controlled evaluation.

## Limitations
- Duration labels inherit the timing precision and bias of human annotations.
- The baseline does not model singing melisma, vibrato, breath, tempo, phrase-level prosody, or tone-conditioned duration.
- It does not process raw audio or recognize lyrics on its own.
- Rights and consent flags remain declarations, not independent legal verification.
- Synthetic tests do not establish real-world speech or singing accuracy.
