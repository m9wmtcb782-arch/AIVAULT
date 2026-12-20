# DH-28 — AIVAULT JavaScript G2pM CPU Core

## Result
AIVAULT has a JavaScript CPU implementation of the Mandarin G2pM inference graph and a SHA-256-verified asset loader. This PR adapts the published TypeScript implementation in mnaoizy/charsiu-js. AIVAULT has now independently reproduced the ten-case actual-weight Mandarin G2P oracle with all five pinned upstream assets verified by SHA-256.

## Immutable upstream revision
- Implementation: https://github.com/mnaoizy/charsiu-js/blob/5cdd09f6366cf51cfc63f39a2b9978a219882ca2/src/g2pm.ts
- Assets: https://github.com/mnaoizy/charsiu-js/tree/5cdd09f6366cf51cfc63f39a2b9978a219882ca2/assets
- Export script: https://github.com/mnaoizy/charsiu-js/blob/5cdd09f6366cf51cfc63f39a2b9978a219882ca2/scripts/export_g2pm.py
- Upstream oracle: https://github.com/mnaoizy/charsiu-js/blob/5cdd09f6366cf51cfc63f39a2b9978a219882ca2/test/g2pm_oracle.json

Five asset SHA-256 values were recomputed from the exact files at that immutable commit during the AIVAULT verification run; all five matched the pinned values:
- g2pm_cedict.json: 1ba00927850fc390243f9ca0f0f8f9e0bf73020f1ed0dd5d6c92438a8843bc09 (190,924 bytes)
- g2pm_char2idx.json: 515f2a1c8a90153a3079e5e147b75fc5558ab03114816be567b9ecc85d9a33f0 (68,962 bytes)
- g2pm_idx2class.json: 5a13a81d8b219b63f3f584f9f0e8e604dca91ec4268f5528798e5c79254b8863 (7,129 bytes)
- g2pm_lstm.json: 13b1b50980ad87af521468d79b7cb038021652ef65cd757a7de0000e33a8f0a2 (1,012 bytes)
- g2pm_lstm.bin: e460f9e1d342406a57557766690d54c5b40c7a0bc55c7c211b6dae89f5c4db0c (1,606,192 bytes)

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
- tests/digital-human-g2pm-upstream-oracle.test.mjs — opt-in ten-case upstream golden corpus and DH-26 phone-vocabulary integration (`AIVAULT_RUN_G2PM_INTEGRATION=1`).

The model supports convert(text,{tone:true,charSplit:true}) and predict(text,options), and can be passed directly as the g2p provider to DH-26 alignMandarinLyrics(). The browser lab includes the upstream ten-case Mandarin G2P oracle. The DH-26 pinyin-to-phone transformation table was checked against upstream src/phonemize-zh.ts and matches its transform and rhyme tables. The DH-26 mapping now also normalizes accepted ü spellings to the model's v finals (for example nü3 → n,v3 and lü4 → l,v4), with a regression test.

## Licensing and attribution
- JavaScript G2pM port adapted from charsiu-js, MIT License, copyright charsiu-js contributors. Retain attribution and MIT notice when redistributing adapted code.
- Neural model implementation/weights derive from kakaobrain/g2pM, Apache License 2.0, copyright Kyubyong Park and Seanie Lee. Preserve Apache notice/license when redistributing.
- CEDICT-derived dictionary data is CC-CEDICT-derived and CC BY-SA 4.0. Attribute CC-CEDICT/MDBG and contributors. If redistributing the dictionary or an adaptation, comply with share-alike. The dictionary is fetched at runtime and is not copied into this repository by this PR.
- Upstream attribution: https://github.com/mnaoizy/charsiu-js/blob/5cdd09f6366cf51cfc63f39a2b9978a219882ca2/ATTRIBUTION.md
- CC-CEDICT license: https://cc-cedict.org/wiki/start

## Verification boundary
- **Actual pinned assets:** all five assets were fetched from immutable upstream commit `5cdd09f6366cf51cfc63f39a2b9978a219882ca2`; their byte lengths and SHA-256 digests were independently recomputed and all five matched the PR's pinned hashes.
- **Actual-weight ten-case oracle:** 10/10 expected Mandarin pinyin sequences matched. The run used the exact fetched PR-head inference logic reproduced in an isolated JavaScript V8 execution context, loaded with the real verified upstream assets. Cases include polyphones such as 长、行、乐、重、都、便.
- **DH-26 phone mapping cross-check:** the ten actual-weight pinyin outputs were independently passed through a reproduction of the DH-26 Charsiu split rules and the exact 212-label phone vocabulary; all emitted phone labels existed in that vocabulary. A new assertion was added to the opt-in upstream oracle test to exercise the actual DH-26 modules end-to-end when the Node integration test is run.
- **Pinyin ü edge case:** source inspection found that the parser accepted ü but did not normalize it to the Charsiu v finals. The DH-26 mapper now normalizes ü to v and includes regression coverage for nü3 and lü4. The two expected mappings were checked in an isolated reproduction; the formal Node test has not been run.
- **Execution qualification:** the actual-weight G2P and phone-map cross-checks were isolated V8 reproductions of the PR inference and DH-26 mapping logic, not imports/runs of the repository checkout, not the opt-in Node test runner, and not GitHub Actions. They verify the real model weights and reproduced mapping math against the ten expected pinyin sequences; the formal PR test command still needs to be run in a repository checkout.
- A separate local isolated Node.js v22.16.0 reproduction of the fetched PR-head synthetic/core/loader/DH-26 integration test logic ran 10/10 tests PASSED. Because direct Git clone/network access was unavailable, it was reconstructed in a temporary workspace from GitHub-fetched files; treat as local verification, not CI.
- No GitHub Actions run exists for the current PR head. The existing install workflow, when run, is not a substitute for these unit/integration tests.
- Browser/iPhone Safari execution, CORS, cold-load latency, memory footprint, long-lyric performance and pronunciation accuracy on Taiwanese lyrics/singing remain REQUIRES TEST.
- Ten-case parity does not establish general Mandarin accuracy or singing/forced-alignment accuracy. Upstream's published benchmark is not an AIVAULT benchmark.
- Unsupported Latin/digit units are preserved by G2pM but DH-26 phoneme conversion currently rejects them until text normalization/multilingual handling is implemented.

## Rollback
Close successor PR #190 or revert commits on feat/aivault-digital-human-dh28-g2pm-js-core-rebased. Original stale-base draft PR #185 is superseded. No persistent main-branch file remains. During development, the lab page was accidentally added to main once and then deleted in a follow-up commit; main currently returns 404 for that path, but Git history contains the temporary add/delete pair. No existing UI was modified. No Supabase, agent-role, workflow, secret or second-base changes were made.
