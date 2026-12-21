# DH-47 — AIVAULT Native Forced Phoneme Alignment

## Purpose
DH-47 aligns a known text-derived phone sequence to DH-46 frame-level acoustic model scores using monotonic Viterbi decoding.

## Pipeline
1. DH-44 resolves the supplied text to Pinyin and DH-37 phone units.
2. DH-46 produces per-frame class probabilities from local DH-42 acoustic features.
3. DH-47 finds the highest-scoring monotonic assignment of frames to target phones.
4. The result returns one time interval per target phone, with source character, Pinyin, tone, frame count and an uncalibrated mean score. The end-to-end wrapper requires the DH-42 feature object to retain the source audio SHA-256.

## Constraints
- Every target phone must exist in the DH-46 model class list.
- Every target phone receives at least one frame; no target phones are silently skipped.
- Frame times must be strictly increasing.
- Unknown DH-44 characters are rejected rather than guessed.
- Silence and space tokens require corresponding \`sil\` / \`sp\` labels in the acoustic model if present in the target sequence.
- The aligner currently assigns the full supplied frame sequence to the supplied target sequence; callers should include reviewed silence/pause phones when leading, trailing or internal silence must be represented.

## Limits
- This is a forced aligner for known text, not speech recognition or lyric transcription.
- It does not separate vocals from accompaniment.
- Softmax scores are uncalibrated and not alignment confidence probabilities.
- Synthetic tests verify the algorithm, not real singing alignment accuracy.
- Real recordings, browser/iPhone timing and singing performance remain REQUIRES TEST.
