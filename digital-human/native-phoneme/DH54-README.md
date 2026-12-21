# DH-54 — Native Singing Alignment Evidence Audit

## Purpose
DH-54 audits existing DH-47 forced-alignment phone boundaries using DH-49 singing-analysis frames and note-event candidates. It preserves the original alignment and produces evidence summaries plus manual-review flags.

## API
`auditDH54SingingAlignment(alignment, singing, options)`

Inputs must use the DH-47 and DH-49 schemas and the same source audio SHA-256. Options include a bounded boundary window and minimum frame support.

## Evidence
- Per-phone voiced-frame coverage (diagnostic only) and median F0.
- Low voiced coverage does not itself trigger a review flag: unvoiced consonants naturally lack sustained F0 evidence.
- Start/end boundary frame support and left/right pitch-step cue.
- Note events crossing a phone boundary.
- Explicit manual-review reasons.

## Important interpretation
This is an evidence audit, not a new forced-alignment model. Pitch jumps may be musically correct. Mixed-mono F0 may follow instruments. Note overlap does not prove an incorrect phone boundary. No boundary is automatically moved, and the output is not a calibrated confidence probability.

## Tests
`node --test digital-human/native-phoneme/dh54-singing-alignment-audit.test.mjs`

Synthetic unit tests do not establish real-song alignment accuracy. Rights-cleared recordings and browser/iPhone performance remain REQUIRES TEST.
