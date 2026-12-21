# DH-56 — Reviewed Alignment to Viseme Timeline

## Purpose
DH-56 adapts DH-55's explicitly human-approved phone boundaries into the existing DH-48-compatible viseme timeline builder. It is an adapter and provenance layer, not a new phonetic or animation model.

## API
`buildDH56ReviewedVisemeTimeline(review, { buildVisemeTimeline, timelineOptions })`

- `review` must be a DH-55 artifact.
- `buildVisemeTimeline` is injected and must be compatible with `buildDH48VisemeTimeline`.
- The adapter passes DH-55's `reviewedSegments` to the builder and verifies every returned phone identity and boundary.
- Original timestamps, correction audit, source audio hash and review batch ID remain in the result.

## Dependency decision
DH-48 is still a separate unmerged PR. To avoid importing a file that is absent from the DH-55 base branch, DH-56 uses dependency injection. Once DH-48 is integrated, the caller can pass its builder without rewriting DH-56.

## Guardrails
- No automatic boundary changes.
- No mutation of DH-55 input.
- No audio upload, ASR, source separation, model training or inference.
- The adapter rejects mismatched source hashes, phone counts, phone identities and timestamps.
- The mapping remains rule-based and requires phonetic review; this does not establish lip-sync perceptual quality.

## Validation
Synthetic tests are authored in `dh56-reviewed-viseme-timeline.test.mjs`. They are NOT VERIFIED until executed on the exact PR head in a supported Node environment. Real rights-cleared singing recordings and browser/iPhone rendering remain REQUIRES TEST.

## Rollback
Close this PR or revert its three commits. No main-branch workflow, Supabase schema, existing roles, UI, secrets or second-base repository is modified.
