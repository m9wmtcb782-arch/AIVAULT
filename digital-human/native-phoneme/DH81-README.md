# DH-81 — Annotation quality and inter-rater reliability audit

## Purpose
Calculates descriptive annotation consistency statistics from DH-78 reviewer labels and DH-80 adjudication status. It is a quality-control report, not a truth detector.

## Input
Each pair contains:
- `pairId`: unique pair identifier.
- `sourceGroupIds`: caller-supplied performance/source groups; non-empty and unique within a pair.
- `annotations`: at least two records, each with a distinct `reviewerId` and one of `SAME_PERFORMANCE`, `DIFFERENT_PERFORMANCE`, or `UNCERTAIN`.
- Optional `adjudicationStatus`: `NONE`, `PENDING_ADJUDICATION`, or `ADJUDICATED_BY_HUMAN`.
- Optional `subgroups`: caller-supplied non-empty key/value strings, such as genre, recording environment, or song cohort.

## Statistics
- Exact-label agreement, decisive agreement, unanimous-uncertain rate, disagreement rate, and disagreement-or-uncertainty rate.
- Label counts and proportions.
- Cohen's kappa for each reviewer pair over their overlapping pair records, with confusion matrices.
- Fleiss' kappa when every pair has the same number of ratings.
- Pending and completed human-adjudication rates.
- Descriptive subgroup pair counts and unique source-group counts, with configurable minimum-count warnings.

## Interpretation and limits
- Kappa and raw agreement measure consistency, not factual correctness.
- Kappa is affected by label prevalence and marginal distributions; read it alongside raw agreement and class counts.
- Variable ratings per pair make Fleiss' kappa unavailable; pairwise Cohen statistics are still reported for overlapping records.
- Constant marginals can make kappa undefined; the module reports null plus a warning instead of fabricating a value.
- Configured minimum counts (defaults: 30 pairs and 10 unique source groups) are reporting warnings only, not proof of statistical power.
- Repeated source groups can create dependent observations. This version reports descriptive counts only and does not claim confidence intervals or population representativeness.
- Reviewer identities, source groups, subgroup values, and adjudication status are caller-supplied and unauthenticated.
- DH-80 adjudicated outcomes are not treated as independent ground truth and are excluded from the initial inter-rater agreement calculations; the audit uses the original reviewer labels.

## API
`auditDh81AnnotationQuality({ pairs, minimumPairCount, minimumUniqueSourceGroups })`

## Verification
Fourteen Node tests authored, NOT RUN. No real annotated corpus has been audited. No accuracy, threshold quality, or production readiness is claimed.

- `rawAgreement.decisiveAgreementPairs` counts only unanimous decisive SAME/DIFFERENT labels; unanimous UNCERTAIN is reported separately and is not counted as decisive agreement. `decisiveAgreementRate` uses all audited pairs as its denominator.
- `pairEvidence` preserves an explicit `finalAdjudicatedLabel` for downstream review gates while retaining the original reviewer labels.
- When adapting a DH-80 decision, map `decision.status === "ADJUDICATED_BY_HUMAN"` to `adjudicationStatus: "ADJUDICATED_BY_HUMAN"` and `decision.finalLabel` to `finalAdjudicatedLabel`; do not replace or overwrite the original reviewer annotations.
- For DH-77 calibration integration, pass the original DH-78 `pairDistance` into each DH-81 audit pair; DH-81 preserves it in `pairEvidence` so DH-82 can verify that the calibrated distance is the audited source distance.

- `createDh81AuditPairFromDh78` preserves `candidateKind`; exact-hash cases require zero distance, identical source hashes, and `SHA256_EXACT_V1`, and remain distinguishable from DTW candidates in `pairEvidence`.
- `createDh81AuditPairFromDh78` is the explicit adapter from original DH-78 annotation records and an optional DH-80 decision into the DH-81 input schema. It preserves the original pair distance and reviewer labels, validates shared audio metadata and reviewer identity separation, and maps a decisive DH-80 result without replacing the original ratings.
