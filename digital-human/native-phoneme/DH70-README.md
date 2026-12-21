# DH-70 — Human-reviewed viseme mapping evidence

DH-70 is the explicit human-review gate for DH-56 Mandarin phone-to-Dark-Star viseme profiles.

## Purpose

The current DH-56 mapping file contains 66 provisional candidates and zero approved mappings. DH-69 correctly blocks production morph generation until a phone-to-viseme entry has approved evidence. DH-70 provides a deterministic, local-only way to record those decisions without promoting hypotheses automatically.

## Input

- The DH-56 candidate mapping set.
- The pinned DH-57 channel-binding manifest.
- A DH-39 corpus manifest.
- Zero or more explicit reviewer decisions, each bound to the mapping-set ID, GLB Git Blob SHA-1 and exact phone.

For an \`approve\` decision, DH-70 additionally requires:
- An existing DH-39 sample with an approved annotation.
- A matching audio SHA-256.
- Mandarin language matching the mapping set.
- \`singing\` or \`mixed\` recording mode.
- Approved viseme/lip-sync calibration usage scope.
- A corpus annotation containing the exact phone.
- Rights and consent declarations.
- A SHA-256 hash of the local reference video, its duration, and one to 24 strictly ordered observed frame timestamps within that video.
- Reviewer identity and review date matching the DH-39 annotation review provenance.
- An accepted human review method and written rationale.

## Decisions

- \`approve\`: only this decision can turn a candidate into a DH-56 approved mapping entry, and only after evidence validation.
- \`reject\`: records a rejection reason; rejected entries are never emitted to the production map.
- \`needs_review\`: remains a candidate with a review marker; it is never emitted.
- No decision: remains pending and unchanged as a candidate.

The function validates the resulting map with the existing DH-56 validator and compiler. It does not relax DH-56 rules.

## Output and readiness

The result contains the revised mapping set, a per-phone decision ledger, validation summary, approved-phone coverage and unmapped phone list.

\`productionEligibleForFullInventory\` becomes true only when every entry is approved with valid evidence and the DH-56 compiler reports no unmapped phones. This is mapping-evidence completeness only; it is not a claim of natural lip-sync quality.

## Guardrails

- No auto-approval, candidate promotion, G2P, ASR, forced alignment or inferred mapping.
- No upload, persistence, Supabase, backend, paid API or GPU.
- Test fixtures are synthetic and do not approve any production entry.
- The committed candidate map remains untouched; the caller must explicitly persist a reviewed output in a separate, reviewed change.
- Rights and consent declarations remain declarations; DH-70 does not independently authenticate them.
- Actual singing performance, reviewer agreement, sample diversity and iPhone Safari remain NOT VERIFIED / REQUIRES TEST.

## Verification

Node tests use a synthetic DH-39 singing sample to exercise evidence checks, exact-hash binding, review provenance, rejection, needs-review and pending states. They do not change the production map or establish real-world mapping correctness.
