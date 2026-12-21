# DH-73 — CTC reference validation and speaker split audit

## Purpose
DH-73 validates the mathematical behavior of the AIVAULT-owned DH-65 CTC forward/backward implementation against exhaustive CTC path enumeration on small examples. It also audits the actual speaker/sample membership of train, validation, and test partitions.

## CTC checks
- Exact negative log-likelihood vs exhaustive path enumeration.
- Frame/class posterior occupancy vs exhaustive weighted path counts.
- Repeated-label handling with mandatory blank separation.
- Softmax-logit gradient vs central finite differences.

## Corpus split audit
- Verifies each sample ID maps to the declared speaker.
- Verifies train/validation/test speaker sets are pairwise disjoint.
- Reports speaker and sample counts per partition.
- Explicitly flags one-singer partitions as weak evidence for generalization.

## Limits
- Small exhaustive fixtures validate recurrence math, not singing accuracy.
- Split audit does not verify consent, data ownership, representativeness, or dataset size.
- No model training, model inference, raw audio, external weights, paid API, backend, or deployment.
- Real singing corpus and held-out singer metrics remain NOT VERIFIED.
