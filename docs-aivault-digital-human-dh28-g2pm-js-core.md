# DH-28 — AIVAULT JavaScript G2pM CPU Core

## Result
AIVAULT now has a JavaScript CPU implementation of the Mandarin G2pM inference graph and a SHA-256-verified asset loader. It is adapted from the published TypeScript implementation in mnaoizy/charsiu-js, which reports 10/10 Mandarin G2P oracle cases matching the official Python g2pM implementation. That upstream result is not an AIVAULT test result.

## Immutable upstream revision
- Implementation: https://github.com/mnaoizy/charsiu-js/blob/5cdd09f6366cf51cfc63f39a2b9978a219882ca2/src/g2pm.ts
- Assets: https://github.com/mnaoizy/charsiu-js/tree/5cdd09f6366cf51cfc63f39a2b9978a219882ca2/assets
- Export script: https://github.com/mnaoizy/charsiu-js/blob/5cdd09f6366cf51cfc63f39a2b9978a219882ca2/scripts/export_g2pm.py
- Upstream oracle: https://github.com/mnaoizy/charsiu-js/blob/5cdd09f6366cf51cfc63f39a2b9978a219882ca2/test/g2pm_oracle.json

Five asset SHA-256 values were computed from the exact files at that immutable commit and pinned in g2pm-asset-loader.mjs:
- g2pm_cedict.json: 1ba00927850fc390243f9ca0f0f8f9e0bf73020f1ed0dd5d6c92438a8843bc09
- g2pm_char2idx.json: 515f2a1c8a90153a3079e5e147b75fc5558ab03114816be567b9ecc85d9a33f0
- g2pm_idx2class.json: 5a13a81d8b219b63f3f584f9f0e8e604dca91ec4268f5528798e5c79254b8863
- g2pm_lstm.json: 13b1b50980ad87af521468d79b7cb038021652ef65cd757a7de0000e33a8f0a2
- g2pm_lstm.bin: e460f9e1d342406a57557766690d54c5b40c7a0bc55c7c211b6dae89f5c4db0c

## Runtime
- One-layer bidirectional LSTM, hidden size 32 per direction.
- 64-dimensional character embedding.
- Two fully connected layers with ReLU.
- CEDICT single-reading lookup plus BiLSTM polyphone disambiguation.
- JavaScript typed-array CPU math; no CUDA, paid API or remote inference.
- Five static model/data files are downloaded from an immutable public GitHub commit and each SHA-256 is checked before parsing.
- User-entered text and audio are not sent to the asset host.

## CPU workload bound
A single inference call rejects more than 512 polyphonic characters before executing the BiLSTM. This prevents unbounded CPU work on a long, highly polyphonic input. Long lyrics must be split into sentence/line chunks by the caller; chunking may change context-sensitive pronunciation and therefore requires accuracy testing.

## AIVAULT files
- digital-human/g2pm-js-core.mjs — inference graph and validation.
- digital-human/g2pm-asset-loader.mjs — immutable asset source and integrity verification.
- tests/digital-human-g2pm-js-core.test.mjs — synthetic CPU graph tests.
- tests/digital-human-g2pm-asset-loader.test.mjs — asset hash/loader tests.
- digital-human/THIRD_PARTY_NOTICES.md — license notices for the port, weights and CEDICT data.
- tests/digital-human-g2pm-upstream-oracle.test.mjs — opt-in ten-case upstream golden corpus (`AIVAULT_RUN_G2PM_INTEGRATION=1`).

The model supports convert(text,{tone:true,charSplit:true}) and predict(text,options), and can be passed directly as the g2p provider to DH-26 alignMandarinLyrics(). The browser lab includes the upstream ten-case Mandarin G2P oracle for an independent AIVAULT parity run. The DH-26 pinyin-to-phone transformation table was checked against upstream src/phonemize-zh.ts and matches its transform and rhyme tables.

## Licensing and attribution
- JavaScript G2pM port adapted from charsiu-js, MIT License, copyright charsiu-js contributors. Retain attribution and MIT notice when redistributing adapted code.
- Neural model implementation/weights derive from kakaobrain/g2pM, Apache License 2.0, copyright Kyubyong Park and Seanie Lee. Preserve Apache notice/license when redistributing.
- CEDICT-derived dictionary data is CC-CEDICT-derived and CC BY-SA 4.0. Attribute CC-CEDICT/MDBG and contributors. If redistributing the dictionary or an adaptation, comply with share-alike. The dictionary is fetched at runtime and is not copied into this repository by this PR.
- Upstream attribution: https://github.com/mnaoizy/charsiu-js/blob/5cdd09f6366cf51cfc63f39a2b9978a219882ca2/ATTRIBUTION.md
- CC-CEDICT license: https://cc-cedict.org/wiki/start

## Verification boundary
- Asset SHA-256 values were computed against the five source files at the pinned upstream commit.
- The original 9/9 local synthetic test result predates the latest 512-polyphone workload-limit test added to the rebased branch. It is not evidence that the current PR head passed the full suite.
- A local isolated Node.js v22.16.0 reproduction of the fetched PR-head source/test logic ran the six core tests, three asset-loader tests and one DH-26 integration test: 10/10 PASSED. The 512-polyphone guard test is included in that result. Because direct Git clone/network access was unavailable, this was reconstructed in a temporary workspace from files fetched through GitHub, not executed from a repository checkout; treat as local verification, not CI.
- No GitHub Actions run exists for the current head commit. The existing install workflow, when run, is not a substitute for these unit/integration tests.
- This does not execute the real upstream checkpoint; the actual-weight oracle integration test remains NOT EXECUTED.
- The ten upstream oracle examples are now encoded as an opt-in integration test. It downloads the pinned public assets and compares actual AIVAULT inference with the upstream expected pinyin; this integration test has NOT been executed.
- The ten-case oracle is included in the browser lab, but AIVAULT has NOT independently run it with these actual weights.
- Browser/iPhone Safari execution, cold-load latency, memory footprint and pronunciation accuracy on Taiwanese lyrics/singing remain REQUIRES TEST.
- Upstream's reported 10/10 oracle parity is not an AIVAULT test result.
- Unsupported Latin/digit units are preserved by G2pM but DH-26 phoneme conversion currently rejects them until text normalization/multilingual handling is implemented.

## Rollback
Close successor PR #190 or revert commits on feat/aivault-digital-human-dh28-g2pm-js-core-rebased. Original stale-base draft PR #185 is superseded. No persistent main-branch file remains. During development, the lab page was accidentally added to main once and then deleted in a follow-up commit; main currently returns 404 for that path, but Git history contains the temporary add/delete pair. No existing UI was modified. No Supabase, agent-role, workflow, secret or second-base changes were made.
