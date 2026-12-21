# DH-56 — Reviewed Alignment to Viseme Timeline

## Purpose
DH-56 validates a DH-55 human-reviewed alignment artifact and passes the reviewed DH-47 segments to an explicitly injected DH-48 timeline builder.

## Data flow
DH-47 original alignment → DH-55 explicit human review → DH-56 integrity checks → DH-48 builder → viseme tracks.

## Dependency boundary
DH-48 is passed as `buildVisemeTimeline` rather than imported by relative path. The DH-48 PR is a separate, unmerged feature branch and is not present in the DH-55 base branch; this explicit dependency avoids a broken import and makes the branch dependency visible. When the DH-48 branch is integrated, pass its `buildDH48VisemeTimeline` export.

## Integrity
- Requires the DH-55 schema and DH-47 origin schema.
- Preserves and checks source audio SHA-256.
- Checks phone identity, correction count, unique audit indices, batch IDs and before/after timestamps.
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
