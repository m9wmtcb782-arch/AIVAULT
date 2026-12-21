# DH-63 — Rights-Cleared Singing Separation Benchmark Manifest

Metadata-only registry for reproducible DH-60/DH-62 evaluation. It does not contain audio or rights documents.

## What it validates
- Unique sample IDs, original audio SHA-256 and reference stem hashes.
- Reference sample rate/duration, sample alignment and independent stem-isolation review flags.
- Explicit rights basis/evidence reference, consent and distinct separation-evaluation/model-training scopes.
- Independent reviewer approval.
- Speaker- and corpus-sample-disjoint development, validation and test splits.
- Cross-link to a separately supplied DH-39 sample: ID, original audio hash, approved annotation, rights declaration and singing/mixed recording mode.

## Important boundaries
- The validator does not authenticate evidence references or establish legal rights.
- The boolean isolation/alignment fields are reviewer declarations, not signal-level proof.
- The manifest starts empty; no real audio, stems, speaker records or evidence are bundled.
- A test split is mandatory. Speaker identity must be pseudonymous and consistent across samples.
- Training permission is explicit and separate; separation-evaluation consent does not imply model-training consent.

## Test
\`node --test digital-human/native-phoneme/dh63-rights-cleared-separation-benchmark-manifest.test.mjs\`

Synthetic tests validate schema gates only. Real rights-cleared corpus creation and human review remain REQUIRES TEST.
