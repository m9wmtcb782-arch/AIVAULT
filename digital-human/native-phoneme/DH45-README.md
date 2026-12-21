# DH-45 — Rights-Gated Native Model Evaluation

DH-45 evaluates a DH-44 pronunciation model against a separately collected held-out DH-39 manifest.

## Metrics
- Character accuracy: correctly predicted Pinyin syllables / all evaluated characters.
- Exact-sentence accuracy: sentences for which every character's Pinyin is correct.
- Per-character accuracy and unresolved counts.
- Gold-to-predicted confusion counts, including `<UNRESOLVED>`.
- Speaker overlap is explicitly reported as NOT CHECKED because DH-44 model artifacts omit speaker identifiers; sample/audio disjointness alone does not establish speaker independence.

## Required evaluation rights
The only public entry point is `evaluateDH45FromManifest(model, manifest)`.
Every admitted sample must:
- Pass DH-39 schema validation.
- Have approved annotation and reviewer provenance.
- Have explicit consent.
- Have a usage scope containing `evaluation`.
- Include one reviewed Pinyin syllable per Han character.
- Have a unique sample ID and source-audio SHA-256 that do not overlap model training provenance.

Draft/unapproved or evaluation-rights-ineligible samples are excluded and reported. The evaluator rejects sample-ID and source-audio-hash leakage. It does not claim speaker-overlap verification because the DH-44 model artifact intentionally omits speaker identifiers. Speaker-independent evaluation remains NOT VERIFIED until a separate privacy-preserving speaker-disjoint split is supplied.

## CLI

```bash
node tools/digital-human/evaluate_dh45_model.mjs model.json heldout-manifest.json report.json
```

The held-out JSON file must be a DH-39 manifest with a `samples` array. The CLI does not generate a split or invent data.

## Limits
- A high score on a tiny or unrepresentative test set is not production accuracy.
- No real AIVAULT corpus is included or fabricated.
- This evaluates DH-44 text-context pronunciation, not audio-to-phone recognition.
- Real-corpus accuracy and iPhone Safari performance remain REQUIRES TEST.
