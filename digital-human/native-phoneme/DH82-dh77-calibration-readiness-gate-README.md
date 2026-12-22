# DH-82 — DH-81 to DH-77 calibration readiness gate

## Purpose
Checks that DH-77 calibration and holdout pairs are traceable to DH-81 reviewed evidence before threshold calibration is considered.

## Required evidence and policy
- A DH-81 `DH81_ANNOTATION_QUALITY_AUDIT_V1` report with pair-level evidence.
- Explicit caller policy: minimum audited pair count, minimum unique source-group count, minimum decisive agreement rate, minimum Cohen kappa, and maximum pending-adjudication rate.
- Calibration and holdout partitions with unique pair IDs, valid distances, correct source-group cardinality, and no source-group overlap.
- Every DH-77 pair must exist in DH-81 pair evidence, use the exact same source-group IDs, and have a label consistent with either unanimous decisive initial reviews or an explicit DH-80 adjudicator decision.

## Blocking behavior
Returns `BLOCKED` when quality policy fails, pair evidence is missing, labels/groups mismatch, a pair remains unresolved, or audit evidence is insufficient. Returns `READY_FOR_DH77_CALIBRATION_REVIEW` only when all supplied checks pass.

## Boundaries
- A READY result is a contract/policy pass only; it is not evidence that labels are true or that the data is representative.
- Kappa and agreement thresholds are caller-selected policies, not universal scientific cutoffs.
- DH-82 trusts caller-supplied reviewer IDs and source-group provenance.
- DH-82 does not compute audio features, validate audio files, select a threshold, or update DH-74/DH-76.
- DH-77 must still independently validate both classes, pair/group leakage, and its own inputs.

## API
`assessDh82CalibrationReadiness({ auditReport, calibrationPairs, holdoutPairs, policy })`

## Exact-hash exclusion
DH-82 blocks `EXACT_SOURCE_HASH_MATCH` records from DTW calibration partitions, verifies candidate-kind agreement, and requires the DH-81 report to cover exactly the calibration plus holdout pair set. Unrelated exact-hash review evidence cannot inflate the calibration quality metrics.

## Verification
Thirteen Node tests authored, NOT RUN. No real labelled corpus evaluated and no calibration performance claimed.

- DH-82 validates the shape of every DH-81 pair-evidence record, including distinct reviewers, labels, source groups, and adjudication fields. The decisive-agreement policy uses DH-81's explicit `decisiveAgreementPairs` count; missing or inconsistent evidence blocks calibration review.

- DH-82 requires the DH-81 pair evidence to carry the original DH-78 `pairDistance` and compares it exactly with the distance supplied to DH-77. Missing or substituted distances block readiness. The integration adapter must map DH-78 export `distance` to DH-81 `pairDistance` without recomputing or rounding it.
- For DH-80 adjudicated records, the decisive `finalAdjudicatedLabel` takes precedence over the original reviewer disagreement. An adjudicated status without a decisive final label is invalid.
