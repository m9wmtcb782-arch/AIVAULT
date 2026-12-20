# DH-26 — Mandarin Lyrics and Phoneme Forced Alignment

## Files
- `digital-human/mandarin-lyrics-alignment.mjs`
- `digital-human/mandarin-lyrics-pipeline.mjs`
- `tests/digital-human-mandarin-lyrics-alignment.test.mjs`

## Architecture
1. Caller supplies a G2pM-compatible `convert(text)` implementation. The adapter preserves one pinyin syllable per spoken text unit and drops punctuation only.
2. Pinyin with tone digits is converted to Charsiu Mandarin phone units. The transformation table covers y/w orthography, j/q/x + ü, retroflex syllables, erhua and common rhyme variants.
3. Phone strings map to the exact ordered model phone vocabulary.
4. DH-25 waveform model supplies 16 kHz frame logits. DH-26 applies per-frame softmax and Charsiu-style dynamic-time-warping forced alignment against the target phone sequence.
5. Output contains phone-level, text-unit-level and silence intervals, plus model and alignment metadata.

## Algorithm
The implementation is adapted from the public charsiu-js Mandarin forced-alignment design: G2pM pinyin -> initial/final phone sequence -> phone vocabulary IDs -> wav2vec2 frame-classification posterior -> DTW. Upstream implementation source: https://github.com/mnaoizy/charsiu-js (MIT); original research: https://github.com/lingjzhu/charsiu (MIT). The DP uses negative log posterior costs and bounded rolling score rows plus byte backpointers. It caps frames at 30,000 and DP cells at 4,000,000 by default.

## API
- `g2pMandarinTextUnits(text, g2p)` — injected G2P output to text-unit/pinyin pairs.
- `mandarinSyllablesToPhoneSequence(syllables, phoneVocabulary)` — split pinyin into target phones and map IDs.
- `forcedAlignMandarinLogits({...})` — pure CPU DTW over frame logits.
- `alignMandarinLyrics({...})` — connects injected G2P, DH-25 acoustic model and DTW.

## Verification boundary
- Synthetic tests are authored but NOT EXECUTED in this environment.
- G2P weights/assets are not bundled; no unverified model or training corpus is claimed as AIVAULT-owned.
- Real DH-25 ONNX model artifact SHA-256 and real inference remain NOT VERIFIED.
- Mandarin accents, noisy recordings, music accompaniment, singing, sustained vowels, melisma and timing quality require real-audio evaluation.
- Alignment is transcript-conditioned estimation, not proof that the supplied lyrics were sung correctly. Low confidence, omitted characters and repeated chorus sections need later quality checks.
- Frame resolution is model-dependent (currently 10 ms candidate); this limits timing precision.

## CPU, cost and privacy
Pure JavaScript CPU DP; acoustic inference uses DH-25 ONNX Runtime Web WASM. No CUDA or paid API. Audio is processed locally and is not uploaded by these modules. No Supabase, roles, secrets, workflow files or existing UI changed.

## Rollback
Close PR #183 or revert its commits. This branch is stacked on DH-25 / PR #182; do not merge before DH-25 is merged and its real model artifact is verified.
