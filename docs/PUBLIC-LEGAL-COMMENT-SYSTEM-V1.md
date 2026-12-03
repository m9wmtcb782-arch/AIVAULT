# AIVAULT Public-Web Legal Comment Review System V1

Owner: 凌逸豪 (Ling Yihao)
Repository: m9wmtcb782-arch/AIVAULT
Branch: feat/public-legal-comment-review-v1
Release posture: proposal and isolated source only; no production deployment.

## 1. Product definition

The system receives a user-defined research instruction, discovers relevant public news and discussions, reviews the legal issues, prepares source-backed questions and a contextual comment draft, and waits for the user to approve that exact draft for that exact destination before publishing.

This is a legal-research and public-discussion assistant. It is not a mass-commenting, account-farming, artificial-consensus, or engagement-manipulation system.

## 2. Mandatory publish policy: approval required

The only enabled publication mode is APPROVE_BEFORE_PUBLISH.

State machine:
- DISCOVERED: public item found; not yet reviewed.
- ANALYZING: facts and legal sources are being checked.
- DRAFT: a proposed comment exists; it cannot be published.
- PENDING_APPROVAL: exact text, destination, platform, source citations, and risk notes are shown to the user.
- APPROVED: user explicitly approved this exact immutable draft and destination.
- PUBLISHING: backend atomically claims the approval for one publication attempt.
- PUBLISHED: platform confirms a publication identifier/permalink.
- REJECTED / NEEDS_REVISION / EXPIRED / FAILED: terminal or review-required states.

Security invariants:
1. A draft is never publishable merely because an AI worker marked it complete.
2. Approval is bound to user ID + draft ID + content hash + destination ID/URL + platform + expiry.
3. Any edit to text or destination invalidates the prior approval and requires a new approval.
4. The browser cannot call a platform connector with a bearer token or platform secret.
5. The server rechecks owner, state, content hash, destination, expiry, platform permission, and one-time claim before publishing.
6. The same approval cannot be consumed twice; use a unique publication idempotency key.
7. If a platform response is ambiguous, reconcile by querying platform state before retrying to avoid duplicate comments.
8. Record approver, approval time, content hash, publication result, platform object ID, permalink, and failure reason.
9. No publish action occurs for a rejected, expired, edited, unverified, or unsupported destination.

## 3. User task format

Required instruction fields:
- Topic / legal domain (e.g. government procurement, administrative law, food safety, tax, constitutional rights).
- Search terms and optional exclusions.
- Target content types (news, public Threads posts, forums, public comment pages).
- Jurisdiction (default Taiwan only when explicitly selected).
- Time range.
- Research depth and maximum candidates.
- Preferred comment tone (neutral question, legal analysis, request for clarification).
- Allowed platforms.

The user can also provide a URL and ask the system to review that specific item.

## 4. Research pipeline

1. Task intake: validate user scope and create a research task.
2. Discovery: search approved sources and platform APIs; deduplicate URLs and post IDs.
3. Capture: preserve canonical URL, author/platform metadata where permitted, retrieval timestamp, content hash, and limited excerpts needed for analysis.
4. Issue spotting: identify legal questions without assuming the news report is complete or accurate.
5. Source verification: retrieve primary statutes, official agency material, judgments, legislative records, and reliable reporting.
6. Analysis: distinguish verified facts, attributed claims, legal interpretation, counterarguments, and unknowns.
7. Drafting: prepare a contextual comment with concise reasoning and source links.
8. Quality gate: detect unsupported claims, personal data, defamatory assertions, duplicates, inflammatory language, and platform-rule conflicts.
9. Approval: display the exact target and exact comment; require an explicit user action.
10. Publication: call only the platform's documented and authorized API after server-side approval validation.
11. Audit: preserve immutable approval and publication records.

## 5. Legal-analysis output contract

Every candidate review must contain:
- Summary of the source item.
- Facts confirmed by primary or reliable sources.
- Claims in the source that remain unverified.
- Applicable laws / judgments with jurisdiction and effective date.
- Legal issues and why each issue arises.
- Questions that could fairly be put to the author, agency, or public discussion.
- Relevant counterarguments or alternative interpretations.
- Draft comment.
- Source URLs and retrieval timestamps.
- Confidence labels: CONFIRMED, NOT VERIFIED, REQUIRES REVIEW, BLOCKED.

Do not invent statute numbers, case numbers, quotations, facts, or source links. A legal question is not automatically proof of illegality.

## 6. Platform connector policy

### Threads first
Use Meta's official Threads API only. The application must be registered as a Threads-use-case app and the user must authorize the account through OAuth. The permission set must be limited to the operations actually used:
- threads_basic for account authorization.
- threads_keyword_search for public keyword/topic search, subject to Meta App Review and approval.
- threads_manage_replies and threads_content_publish for permitted reply publication, subject to Meta's current permission rules and App Review.
- Add other scopes only when a documented feature requires them.

Before approval for public keyword search, do not claim broad public Threads search is available. A development-mode app may have restricted access. Do not use unofficial scraping, session-cookie automation, or third-party paid scraping services as a workaround.

### Other websites
A website is eligible for automated publishing only if it provides an official API or an expressly permitted integration method that supports the intended comment action. Otherwise provide a link and a copy-ready draft for manual posting. Do not bypass CAPTCHA, login challenges, rate limits, access controls, or anti-automation restrictions.

## 7. Initial architecture

- Task UI: create task, candidate list, evidence view, draft editor, approval/reject controls, publication history.
- Search adapters: general web search and approved platform search.
- Evidence service: source metadata, retrieval timestamps, hashes, citations.
- Legal analysis workers: issue spotting, statutory research, judgment research, counterargument review.
- Draft service: contextual comment composition and revision.
- Review gate: quality, evidence, privacy, duplicate, and policy checks.
- Approval service: immutable approval record and one-time authorization.
- Publisher: platform-specific connector; no direct client publishing.
- Audit service: append-only event history.
- Queue: bounded concurrency, retries, backpressure, per-user quotas, and kill switch.

The existing ANCN collaboration pool may provide bounded research workers later, but the external publication service must remain separate and approval-gated. A count of logical pool records is not evidence of live model inference.

## 8. Proposed data model (not yet migrated)

- public_comment_tasks: owner, instruction, scope, status, created_at.
- public_comment_candidates: task, platform, canonical_url, platform_object_id, source_hash, retrieved_at, review_status.
- public_comment_evidence: candidate, source_url, source_type, title, excerpt, retrieved_at, content_hash, verification_status.
- public_comment_drafts: candidate, owner, text, content_hash, version, status, created_at.
- public_comment_approvals: draft, owner, content_hash, destination_hash, approved_at, expires_at, consumed_at, idempotency_key.
- public_comment_publications: approval, platform, external_object_id, permalink, status, response_metadata, created_at.
- public_comment_audit_events: actor, event_type, entity_id, event_payload, created_at.

All tables require owner-scoped RLS. Approval consumption and publication claim must be atomic. Do not use broad authenticated ALL policies.

## 9. Free-first and cost controls

- No paid LLM, scraping API, search API, or third-party publisher is activated by default.
- Use existing authorized/free resources only after checking quota and capability.
- Search and analysis are separate from publishing; no paid fallback.
- Show estimated/actual provider usage where available; block paid providers unless the owner explicitly enables them.
- Threads API access is subject to Meta app permissions, review, quotas, and platform policies; do not assume access is immediate or guaranteed.
- Start with a small pilot and bounded candidate count; do not dispatch 100,000 workers per task.

## 10. Delivery phases and acceptance

Phase A — Review workbench (read/search and draft only):
- Create tasks and search public sources.
- Save candidates and evidence.
- Generate legal issue analysis and comment drafts.
- No publication endpoint enabled.

Acceptance:
- Each legal claim has a source or is marked NOT VERIFIED.
- Every draft is bound to a specific candidate URL.
- Editing a draft changes its hash and clears approval.
- No publish action exists in the browser.

Phase B — Approval ledger:
- Add owner-scoped schema and RLS proposal.
- Add server-side approval/rejection and immutable approval hash.
- Add tests for wrong owner, edited draft, changed destination, expired approval, duplicate approval consumption, and replay.

Acceptance:
- No test can publish without a valid unconsumed approval.
- Concurrent duplicate requests result in at most one publication claim.

Phase C — Threads connector:
- Create Meta app and OAuth connection after user-controlled setup.
- Request only necessary scopes.
- Implement keyword search only after Meta grants required permission.
- Implement reply publishing only after explicit approval and supported permission.
- Keep a manual-copy fallback until App Review and live tests succeed.

Acceptance:
- Confirmed test account can search an approved public keyword and publish one user-approved test reply.
- Verify published post ID/permalink against Threads.
- Verify duplicate approval replay does not create a second reply.

Phase D — Additional platforms:
- Add one connector at a time after checking official API and terms.
- Unsupported platforms remain draft-and-copy only.

## 11. Security and scope exclusions

- No fake accounts, sockpuppets, impersonation, undisclosed coordinated campaigns, mass duplicate comments, flooding, or artificial consensus.
- No unsolicited bulk replies.
- No publishing of personal data, doxxing, threats, or unverified accusations.
- No legal advice representation: outputs are research and analysis, not a substitute for counsel.
- No production DB migrations, Edge Function deployment, secret changes, or paid API activation in this proposal phase.
- Do not modify existing AIVAULT pages or the second base.

## 12. Current status

- Branch created: feat/public-legal-comment-review-v1.
- Product and workflow specification added in this branch.
- Publication mode: APPROVE_BEFORE_PUBLISH.
- Threads API implementation: NOT STARTED.
- Meta app / OAuth / App Review: NOT CONFIGURED.
- Database schema: proposal only, NOT MIGRATED.
- Edge Functions: NOT DEPLOYED.
- Live search/publishing tests: NOT RUN.
- Production UI: unchanged.
