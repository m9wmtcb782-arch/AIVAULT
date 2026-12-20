# DH-29 — Mandarin Lyrics Segmentation and Source Offset Tracking

## Scope
Adds deterministic CPU-side segmentation for long Mandarin lyrics before DH-28 G2pM inference and DH-26 forced alignment. It does not change the G2pM model, forced-alignment algorithm, audio pipeline, UI, Supabase, agent roles or deployment workflow.

## Behavior
- Preserves every Unicode code point in order, including punctuation, whitespace and newlines.
- Prefers phrase boundaries at Chinese/ASCII punctuation and line breaks.
- Enforces the DH-28 limit of at most 512 polyphonic characters per model call.
- A phrase that exceeds the limit is split deterministically at a Unicode code-point boundary and marked `CONTEXT_SPLIT_WARNING`; the engine does not silently claim context-equivalent pronunciation.
- Also enforces a configurable per-segment code-point ceiling (default 2,000).
- Stores both code-point offsets and UTF-16 offsets for every segment and character unit.
- Runs G2pM one segment at a time and validates exactly one pinyin result per Unicode code point.
- Produces `alignmentUnits` that omit punctuation/whitespace but preserve original source offsets for DH-26.

## Important limits
- A forced split can alter polyphone resolution because BiLSTM context is truncated. Every such segment carries an explicit warning.
- This is deterministic text segmentation, not linguistic sentence parsing or semantic chunking.
- Punctuation is retained in source segments but omitted from phoneme alignment units.
- Singing duration, melisma, repeated vowels and cross-line musical phrasing are not solved here; DH-26 acoustic alignment still requires separate singing validation.
- Browser/iPhone Safari performance and the formal repository test suite remain REQUIRES TEST until run in a real checkout/CI.

## Files
- `digital-human/lyrics-segmentation.mjs`
- `tests/digital-human-lyrics-segmentation.test.mjs`

## Verification status
The eight Node tests were run in an isolated temporary Node.js workspace using the exact DH-29 source and test contents fetched from this PR branch: **8/8 passed**. This is a local isolated run, not execution inside a full repository checkout and not GitHub Actions/CI. Repository-level integration and browser/iPhone Safari testing remain REQUIRES TEST.

## Rollback
Close the DH-29 pull request or revert the DH-29 commit on `feat/aivault-digital-human-dh29-lyrics-segmentation`. This branch is stacked on DH-28 PR #190 and is not independently mergeable to main until DH-28 is accepted.
