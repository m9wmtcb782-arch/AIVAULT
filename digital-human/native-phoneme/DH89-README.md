# DH-89 — DH-86 / DH-40 to DH-51 duration-model pipeline

## Purpose
DH-89 joins three existing artifacts:
- DH-86: local Log-Mel features and a reviewed phone sequence.
- DH-40: time-aligned phone intervals with annotator/reviewer approval.
- A separate rights-declaration JSON supplied by the data owner.

It compiles frame-level labels in the format expected by DH-51, then trains and hashes a DH-51 log-normal phone-duration model using the DH-48 speaker-disjoint training partition.

## Compile one sample

```sh
node dh89-annotation-to-duration-pipeline.mjs compile \
  --features dh86-sample.json \
  --annotations dh40-annotations.json \
  --rights rights-declaration.json \
  --out dh51-compiled-sample.json
```

The rights file must be supplied from real provenance; do not invent evidence references:

```json
{
  "basis": "explicit_consent",
  "evidenceRef": "your-real-consent-record-reference",
  "usageScope": "AIVAULT research model training",
  "consentConfirmed": true
}
```

The compiler requires:
- Matching SHA-256 between DH-86 and DH-40 source audio.
- Matching singer IDs.
- DH-40 annotation status approved, annotator ID/date, reviewer ID/date.
- Explicit rights basis, evidence reference, usage scope, and consent declaration.
- Exact match between the DH-86 target phone sequence and the time-aligned DH-40 phoneme units.
- Non-overlapping phone intervals and matching feature dimensions.

Each Log-Mel frame is labelled by its 25 ms window center. Unlabelled frames are omitted while their time gaps are preserved, allowing DH-51 to split duration runs at gaps.

## Train the DH-51 duration model

```sh
node dh89-annotation-to-duration-pipeline.mjs train \
  --samples compiled-01.json compiled-02.json compiled-03.json \
  --out dh51-duration-model.json
```

At least three distinct singers are required so train, validation, and test partitions can be speaker-disjoint. DH-51 learns duration statistics from the training partition only. Unseen phones receive fallback duration priors.

## Verify

```sh
node dh89-annotation-to-duration-pipeline.mjs verify --model dh51-duration-model.json
```

The resulting duration model JSON is directly consumable by DH-88; the integrity fields are additional metadata.

## Integrity and limitations
- The SHA-256 checkpoint hash detects accidental or untrusted changes only when the expected hash is preserved independently; it is not a digital signature.
- Rights fields record declarations and references; this tool does not independently prove ownership, consent, or license scope.
- DH-40 boundaries remain human annotations; the compiler does not infer phone timings.
- Duration priors are experimental and inherit annotation errors. They do not model melisma, vibrato, breath, tempo, or expressive duration yet.
- Synthetic test fixtures do not establish real singing performance.

## Verification
Twelve Node 22 tests pass (12/12). They use synthetic feature and annotation fixtures. Real audio, real consent records, a representative multi-singer corpus, held-out evaluation, and iPhone/browser end-to-end use remain REQUIRES TEST.
