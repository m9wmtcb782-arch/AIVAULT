# DH-38 — AIVAULT-owned Pronunciation Lexicon

Status: schema and resolver scaffold. The production lexicon is intentionally empty.

## Design
- No external dictionary or model weights are bundled.
- Each Hanzi entry has one or more explicitly annotated readings.
- Polyphonic readings require context tags; the resolver never silently chooses between multiple candidates.
- Every reading must carry provenance: source kind, reference, rights note, reviewer, and verification date.
- Missing, ambiguous, or context-insufficient readings remain unresolved for human review.

## Data
`lexicon.json` is an empty production starter, not a claim of dictionary coverage. Test examples are synthetic fixtures only.

## Local test
```sh
node --test digital-human/native-phoneme/dh38-pronunciation-lexicon.test.mjs
```

## Limitations
- This is structured lexical data and deterministic resolution, not a trained language or acoustic model.
- Context tags require an upstream tokenizer/parser or human annotation; this module does not infer sentence syntax.
- A rights note is a provenance field, not a legal determination that source material is reusable.
