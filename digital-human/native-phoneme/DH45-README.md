# DH-45 — Native Model Evaluation

DH-45 evaluates a trained DH-44 model against a separately supplied, held-out labelled set.

## Metrics
- Character accuracy: correctly predicted Pinyin syllables / all evaluated characters.
- Exact-sentence accuracy: sentences for which every character's Pinyin is correct.
- Per-character accuracy and unresolved counts.
- Gold-to-predicted confusion counts, including \`<UNRESOLVED>\`.

## Leakage prevention
Every evaluation example must carry a unique \`sourceSampleId\`. Evaluation refuses IDs present in the model's training provenance and refuses duplicate IDs in the held-out set. This is a sample-ID disjointness check, not proof that recordings or speakers are independent; dataset curation must prevent near-duplicate leakage.

## Example
\`\`\`js
import { evaluateDH45 } from "./dh45-native-model-evaluation.mjs";
const report = evaluateDH45(model, heldOutExamples);
console.log(JSON.stringify(report, null, 2));
\`\`\`

## CLI

```bash
node tools/digital-human/evaluate_dh45_model.mjs model.json heldout.json report.json
```

The held-out JSON file must contain an `examples` array; every example requires a unique `sourceSampleId`, text, and one gold Pinyin syllable per character.

## Limits
- A high score on a tiny or unrepresentative test set is not production accuracy.
- No train/test split is generated automatically; the caller must supply an independently curated held-out set.
- No real AIVAULT corpus is included or fabricated.
- The current DH-44 model is a contextual pronunciation classifier, not an acoustic recognizer.
