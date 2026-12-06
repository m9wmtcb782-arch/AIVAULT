# AIVAULT — Publisher-independent original commentary engine V1

## Product decision

AIVAULT must be able to create original, evidence-based public commentary without depending on a news publisher's content license or full-text feed.

This is not a permission-bypass tool. It separates (A) the right to research facts and write original commentary from (B) the permission and technical rules governing automated access or posting on each third-party platform.

## Core operating model

1. Discover a public issue from user instructions, public factual announcements, official open data, court / legislature / government publications, and sources whose feeds or APIs permit the intended use.
2. Treat the event and underlying facts separately from a publisher's protected expression.
3. Build an evidence ledger from primary sources and independently verified factual records.
4. If a user supplies a media article URL, retain it as a reference. Do not infer that the body was fetched.
5. The user may provide a limited excerpt for analysis. Quote only what is necessary for a genuine critique, identify the source, and assess the Copyright Act Articles 52 and 65 factors case by case. Do not treat attribution or a short character count as an automatic safe harbor.
6. Generate a new, independently worded argument. Do not reproduce article paragraphs, distinctive headlines, photographs, graphics, or paywalled text.
7. Present facts, attributed claims, disputed points, unknowns, and the AI's analysis separately.
8. Generate a comment draft tailored to the selected public discussion and destination.
9. Require the owner to approve the exact text and exact destination before any external submission.

## Source policy: no publisher-specific AI content license as a default dependency

Permitted first-choice materials:
- Public legal texts, official government announcements, court decisions, legislative records, official statistics, and open datasets, subject to their own access and reuse conditions.
- Facts independently confirmed from multiple sources.
- Official feeds/APIs only within their documented terms.
- User-provided material that the user is entitled to provide, handled with provenance and limited quotation.

Do not:
- Crawl or bulk extract a publisher site where its terms prohibit automated access.
- Bypass login, CAPTCHA, paywall, 403, Cloudflare, rate limits, or access controls.
- Reproduce full articles or substantial protected expression as a substitute for the original.
- Present an article as read when only its URL or title is available.
- Assume that RSS access authorizes full-text storage, RAG, model training, or republication.

## Posting modes

### Mode A — Copy-and-open handoff (default, publisher-independent)
- Prepare the final original comment.
- Show the target platform and exact discussion URL.
- Copy the comment and open the destination for the user.
- The user reviews the destination and submits the comment themselves.
- This avoids automated account access and does not require the news publisher to license the AI's analysis, but the user must still follow the destination platform's rules.

### Mode B — Official API submission (optional, platform-specific)
- Use only a documented official API or integration.
- Require account owner setup, scopes/permissions, platform terms review, and any required app review.
- Bind approval to exact text, exact destination, account, and draft version.
- Reconfirm if text, destination, or account changes.
- Record provider response; never claim success before confirmation.

### Mode C — Unsupported destination
- Provide a copyable draft and destination link only.
- No automated login, DOM injection, browser-control evasion, or form submission.

## Anti-abuse and integrity controls

- No fake identities, sockpuppets, impersonation, covert coordination, fabricated engagement, duplicate flooding, or rate-limit evasion.
- One user-directed task should produce a bounded set of distinct, source-grounded drafts, not 100,000 public posts.
- Clearly label AI-assisted content where the destination or applicable rules require it.
- Political and electoral topics: factual, transparent analysis only; no targeted political persuasion, deceptive influence, or artificial consensus.
- Keep a human approval gate for every public post.

## Minimum data model

- issue_task: user instruction, topic, geography, time window, created_by, status.
- source_record: source URL, source type, publisher, retrieval method, access status, terms note, provenance, captured_at.
- evidence_claim: claim text, evidence links, status (VERIFIED / ATTRIBUTED / DISPUTED / NOT_VERIFIED / OUTDATED / OPINION), reviewer notes.
- commentary_draft: original text, source references, destination URL, version, status.
- publication_approval: approver, exact draft hash, exact destination, account identity, approved_at, revoked_at.
- publication_attempt: provider, request ID, result status, timestamp, error code; never store access tokens in this record.

## Acceptance criteria

1. User can request commentary on an issue without selecting or licensing a publisher.
2. The system can produce a draft from official factual sources and independently verified evidence.
3. The system distinguishes facts from opinions and flags unsupported claims.
4. The system does not fetch publisher article bodies unless a permitted method is verified.
5. The system does not reproduce substantial protected expression.
6. The draft includes source links and appropriate attribution where needed.
7. Default handoff copies text and opens the selected discussion URL; the user performs the final submission.
8. Official API posting is unavailable until platform-specific authorization and permission checks pass.
9. Every external submission is bound to exact text, exact destination, and exact account approval.
10. No duplicate flooding, fake identities, or covert coordinated posting.
11. No paid API or service is enabled without explicit owner approval.

## Implementation stages

- Stage 1: original-comment composer and manual copy/open handoff.
- Stage 2: public factual-source connectors and evidence ledger.
- Stage 3: issue discovery, cross-source verification, and draft generation.
- Stage 4: per-platform official API connectors where permitted.
- Stage 5: scale research workers with bounded concurrency and cost controls; do not equate worker count with public posting volume.

## Status

- Product specification: ADDED.
- Browser workbench implementation: NOT IMPLEMENTED in this document.
- Automatic posting: DISABLED by default.
- Publisher-independent content licensing: design goal; does not override platform terms or copyright law.
- Production deployment: NOT PERFORMED.
