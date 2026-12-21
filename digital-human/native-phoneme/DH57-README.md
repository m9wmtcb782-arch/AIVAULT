# DH-57 — Human-reviewed note decision ledger

## Purpose
DH-57 is the explicit human approval gate between DH-55 note-to-syllable mapping and downstream DH-53 singing alignment.

It does not approve anything by default. A note enters `reviewedNoteEventsForDh53` only when a caller supplies an explicit `accept` or `adjust` decision with reviewer provenance.

## API
`applyHumanNoteReviewDecisions({ lyricTimeline, noteTimeline, noteMapping, decisions })`

## Decisions
- `accept`: approve the original DH-55 mapped interval and MIDI note.
- `adjust`: approve caller-supplied start/end and optional MIDI note, constrained to the assigned DH-46 syllable interval.
- `reject`: preserve the rejection in the ledger and do not export the event.
- No decision: candidate remains pending.

Every decision requires a unique decision ID, pseudonymous reviewer ID, UTC ISO timestamp, and review reason.

## Audit and safety
- Preserve original DH-54 candidate and original DH-55 mapped event in the ledger.
- Verify DH-55 assignment-to-candidate and exported-event consistency before accepting decisions.
- Prevent duplicate decisions, unassigned-candidate acceptance, out-of-syllable edits, and overlapping reviewed notes within a syllable.
- Do not mutate caller input.
- Keep pending candidates explicit.

## Limitations
- Reviewer identity and the truth of the review reason are declarations, not independently authenticated.
- Review timestamps and source audio hashes are provenance metadata, not external proof.
- Human decisions do not establish that pitch tracking or the original audio analysis was correct.
- No automatic note recognition, alignment, model training/inference, or deployment.
- Seven synthetic Node tests authored; local execution is NOT VERIFIED. Real recording review and browser/iPhone integration remain REQUIRES TEST.
