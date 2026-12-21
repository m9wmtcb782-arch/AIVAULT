# DH-68 — Human-reviewed DH-67 candidate export

DH-68 converts the DH-67 machine-generated phone/tone candidates into a human-reviewed phoneme timeline. It is the gate between candidate inference and downstream viseme mapping/playback.

## Input

- A complete DH-67 result with its original source audio SHA-256, duration, candidate segments and inherited rights/consent declarations.
- Exactly one explicit human decision for every DH-67 candidate, keyed by candidate index.
- Each decision is bound to the same source audio SHA-256 and records reviewer, review time, evidence reference and review method.

## Decisions

- \`approve\`: requires an explicit phoneme symbol, syllable ID, one-grapheme lyric text, Pinyin, lexical tone, and optionally corrected start/end boundaries. Unknown DH-67 candidates can only be approved when the reviewer supplies a symbol.
- \`reject\`: requires a reason and remains in the rejection ledger.
- \`needs_review\`: requires a reason and blocks phoneme timeline export.

A complete decision set is mandatory. No missing candidate is silently ignored. A timeline is exportable only when no candidate remains in \`needs_review\`. Rejected candidates produce an explicitly partial timeline and remain available in \`rejectedCandidates\`.

## Output

The \`phonemeTimeline\` uses the DH-20 mapper input shape:

\`\`\`js
{
  durationSeconds,
  sourceAudioSha256,
  phonemes: [
    { symbol, start, end, confidence, syllableId, text, pinyin, tone }
  ]
}
\`\`\`

It is shaped for the DH-20 mapper's expected input. The DH-20 runtime file is not present on current main, so direct runtime compatibility is NOT VERIFIED; a tested adapter/integration is still required. The output also groups phones into human-reviewed syllables and preserves a decision ledger, rejected candidates and upstream model provenance.

## Guardrails

- No automatic approval, ASR, forced alignment, G2P, transcript generation or boundary inference.
- No audio upload, persistence, backend, Supabase, GPU or paid API.
- Source audio SHA-256 must match on every review decision.
- Rights/consent evidence is inherited from DH-67 and remains a user declaration, not independent legal verification.
- Review timestamps and evidence references are recorded; they are not independently authenticated.
- Human review does not establish the upstream DH-67 model's accuracy. Sample-rate compatibility, Mandarin singing accuracy, accompaniment handling and iPhone Safari remain NOT VERIFIED / REQUIRES TEST.
- A \`draft_needs_review\` result has \`phonemeTimeline: null\` and must not be passed to viseme generation.

## Verification

Node tests use synthetic DH-67 candidates and synthetic review decisions. They verify validation, source-hash binding, unknown-candidate override, partial/rejected decisions, review-state gating, and DH-20-compatible output shape. This does not establish real audio recognition quality or perceptual lip-sync.
