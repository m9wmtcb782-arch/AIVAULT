# DH-56 — Reviewed Alignment to Viseme Timeline

## Purpose
DH-56 connects a DH-55 human-reviewed alignment artifact to the existing DH-48 Mandarin phone-to-viseme timeline builder.

## Data flow
DH-47 original alignment → DH-55 explicit human review → DH-56 integrity checks → DH-48 viseme tracks.

## Integrity
- Requires the DH-55 schema and DH-47 origin schema.
- Preserves the source audio SHA-256.
- Checks phone identity and correction audit before/after timestamps.
- Keeps original segments in the output; uses reviewed segments for viseme timing.
- Does not mutate the input review artifact or trigger model training.

## Limitations
- DH-48 mapping is rule-based and still requires phonetic review.
- No coarticulation model, facial mesh deformation or renderer integration is added.
- Human acceptance is not proof of phonetic correctness.
- Real rights-cleared singing recordings are required to assess singing lip-sync quality.

## Validation
`node --test digital-human/native-phoneme/dh56-reviewed-viseme-integration.test.mjs`

Synthetic tests are authored; execution is NOT VERIFIED until run in a supported Node environment.
