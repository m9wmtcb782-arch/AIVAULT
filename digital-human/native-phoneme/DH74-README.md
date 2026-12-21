# DH-74 — Speaker-diverse corpus readiness gate

## Purpose
DH-74 adds a pre-training gate for DH-65 experimental CTC training. It enforces configurable minimum numbers of singers per train/validation/test partition and recordings per singer.

## Default policy
- At least 2 distinct singers in each partition.
- At least 2 recordings per singer within that partition.
- All source samples must be assigned exactly once.
- Train/validation/test speakers must remain disjoint.
- DH-65's declaration and human-annotation flags must be present.

The policy can be configured explicitly; passing it means only `READY_FOR_EXPERIMENTAL_TRAINING_ONLY`.

## Legal and scientific limits
- `PASSED_DECLARATIONS_ONLY` does not independently prove consent, ownership, or legal rights.
- Two singers per partition is only a minimum guardrail, not a statistically sufficient corpus.
- This gate does not evaluate model accuracy or singing generalization.
- Test data must not be used for hyperparameter tuning.

## Verification
Six synthetic Node tests are included. No real corpus, audio, training, inference, or deployment is performed.
