# DH-77 — Labelled-pair threshold calibration

## Purpose
DH-77 evaluates candidate-distance thresholds for DH-76 using human-labelled positive and negative pairs. It chooses a threshold on a calibration partition and reports performance once on a separate holdout partition.

## Input contract
Each pair includes:
- `pairId`: unique identifier.
- `duplicate`: human label; true means the pair represents the same underlying performance.
- `distance`: DH-76 normalized DTW distance calculated with the same feature contract and parameters.
- `sourceGroupIds`: one performance/source group for a positive pair; two distinct groups for a negative pair.

The calibration and holdout partitions must contain both classes, have unique pair IDs, and have disjoint source-group IDs. The group identifiers and human labels are supplied by the caller; DH-77 cannot independently verify their truth.

## Method
- Sweep unique observed calibration distances as candidate thresholds.
- Predict a duplicate-review candidate when distance is less than or equal to the threshold.
- Select the threshold with the highest calibration F1 among thresholds meeting the caller-specified minimum precision.
- Break equal-F1 ties by selecting the lower threshold.
- Evaluate the selected threshold once on holdout pairs and report confusion counts, precision, recall, specificity, F1, and false-positive rate.
- No holdout result is used to select or modify the threshold.

## API
`calibrateDh77DuplicateThreshold({ calibrationPairs, holdoutPairs, minimumPrecision })`

## Exact-hash exclusion
Pairs marked `candidateKind: EXACT_SOURCE_HASH_MATCH` are rejected. DH-77 calibrates only the normalized LOG_MEL DTW distance from distinct source hashes; exact byte matches follow the separate DH-78 human-review route.

## Boundaries
- DH-77 produces an experimental report only; it does not change DH-76 defaults, DH-74 corpus readiness, or training.
- A high score on a small or biased dataset does not establish production performance.
- Pairwise source-group disjointness reduces direct leakage but does not establish that the sample is representative of future singers, recording environments, codecs, or songs.
- Human-label quality, performance-group provenance, uncertainty intervals, subgroup evaluation, and larger external validation remain necessary.
- The minimum precision is a caller policy, not a statistically justified universal target.

## Verification
Eight Node tests are authored and have NOT BEEN RUN on this branch. Fixtures are synthetic and verify bookkeeping, leakage checks, threshold selection, and input validation only. No real audio labels, threshold calibration, or detection performance is claimed.
