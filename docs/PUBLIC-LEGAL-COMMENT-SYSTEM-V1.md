# AIVAULT｜AI 公開時事評論與議題協作平台 V1

## 1. Product definition

This product is a user-directed public-affairs research, analysis, and contextual commentary workbench. It is not limited to legal websites or legal topics. It can cover current affairs, public policy, politics, economics, education, technology, justice, social issues, international affairs, culture, and other topics selected by the user.

Legal analysis is an optional specialist capability used when relevant. It is not the default lens for every topic.

The system discovers publicly accessible discussions and reports, checks claims against attributable sources, maps competing perspectives, drafts a context-aware contribution for a specific destination, and waits for the user's explicit approval before any external publication.

Publication mode: APPROVE_BEFORE_PUBLISH only.

## 2. Product principles

- User-directed: the user sets the topic, scope, geography, date range, platforms, and exclusions.
- Evidence-first: distinguish verified facts, attributed claims, analysis, opinion, and unknowns.
- Multi-perspective: represent relevant arguments and counterarguments fairly; do not manufacture balance where evidence is unequal.
- Contextual: every draft is tied to the exact public item and destination it responds to.
- Human-controlled: no external comment is sent without approval of the exact text, destination, and connected account.
- Free-first: no paid search, model, scraping, or publishing service is activated without explicit authorization.
- Platform-compliant: use official APIs or other expressly permitted access. Unsupported destinations remain research links and copy-ready drafts.
- Non-manipulative: no fake identities, sockpuppets, impersonation, artificial consensus, spam, flooding, mass duplicate comments, or covert coordinated campaigns.

## 3. Supported topic domains

The task domain is user-selectable and extensible:
- Current affairs and breaking developments
- Politics, governance, elections, and public policy
- Economy, finance, taxation, and industry
- Education and research
- AI, science, technology, cybersecurity, and digital rights
- Justice, law, constitutional rights, and public administration
- Social issues, labor, housing, transport, health and food safety
- International affairs, diplomacy, trade, and security
- Culture, media, and everyday public discussion
- Custom topic

Political and electoral content must remain factual and politically neutral. The system may compare documented statements, records, policies, and effects, but must not generate political persuasion, endorsements, targeted manipulation, or evaluative rankings of political actors or choices. The user remains responsible for their own views and decisions.

## 4. End-to-end workflow

1. Task setup: user instruction, topic domain, geography, date range, languages, source types, target platforms, exclusions, and desired output.
2. Discovery: search news, official statements, public Threads content where authorized, public forums, and other accessible sources.
3. Intake: preserve canonical URL, source/platform, title, author where permitted, publication time, retrieval time, excerpt, retrieval method, and content hash.
4. Context research: build an event timeline, identify involved parties, compare primary and secondary reporting, and record missing information.
5. Claim verification: label each material statement VERIFIED, ATTRIBUTED, DISPUTED, NOT VERIFIED, or OUTDATED, with source links.
6. Multi-perspective analysis: summarize relevant viewpoints, evidence, consequences, and counterarguments without inventing motives.
7. Optional specialist review: legal, economic, policy, technical, scientific, or other domain analysis when relevant.
8. Drafting: prepare a distinct, context-aware comment for one exact source/destination. Include citations or links where suitable.
9. Human approval: show source, exact destination, connected account, full comment text, evidence, and risk notes. Approval applies only to that immutable version and destination.
10. Publication: only after a valid approval and authorized official connector are available.
11. Audit: preserve approver, timestamp, content hash, destination hash, platform response, external object ID, permalink, and outcome.

## 5. AI collaboration roles

These are logical roles, not a claim that 100,000 live models are already running:
- 暗星: task coordinator, routing, synthesis, user-facing explanation.
- News and event researcher: discover reports and establish timelines.
- Public-discussion researcher: locate relevant public conversations through permitted access.
- Fact-checking researcher: verify claims and source provenance.
- Policy and impact analyst: analyze institutional, economic, social, and practical effects.
- Specialist analysts: law, finance, education, technology, science, international affairs, etc.
- Perspective reviewer: identify counterarguments and missing viewpoints.
- Commentary editor: draft clear, respectful, context-specific contributions.
- Approval and publication controller: enforce authorization, approval, rate limits, and audit records.

The 100,000-agent concept is a capacity-pool target, not a requirement to execute 100,000 workers concurrently for every task. Start with a small bounded pilot and scale only when compute, quotas, observability, and cost controls are proven. A database row or spawned flag is not proof of a live model worker.

## 6. Workbench information architecture

- Task Center: instruction, topic domain, geography, date range, source types, platforms, exclusions.
- Discovery Queue: candidate articles/posts, source metadata, relevance, retrieval status.
- Evidence Desk: excerpts, URLs, timestamps, hashes, claim-level source mapping.
- Issue Analysis: event background, timeline, verified facts, disputed claims, viewpoints, effects, unknowns.
- Specialist Review: optional legal/policy/economic/technical analysis.
- Comment Studio: editable draft bound to one candidate and one destination.
- Approval Desk: exact-text preview, destination/account confirmation, evidence and risk display.
- Publication Ledger: status, platform response, external ID, permalink, timestamp.

## 7. Evidence and analysis contract

Each analysis item must distinguish:
- Verified fact: directly supported by a reliable source.
- Attributed claim: a statement made by a named source or party, not independently established.
- Analysis: reasoned interpretation based on cited facts.
- Opinion: explicitly framed as a viewpoint.
- Disputed: credible sources materially conflict.
- Not verified: insufficient evidence.
- Unknown: information not available.

For time-sensitive topics, record publication and retrieval timestamps. Prefer primary sources for official actions, legal texts, statistics, and statements. Do not convert allegations into facts. Do not infer private motives or personal traits. Preserve material contrary evidence.

Each generated comment should be relevant to the specific post, avoid repetitive boilerplate, avoid unsupported accusations, and disclose uncertainty where needed. Legal questions are not proof of illegality.

## 8. Approval state machine

DRAFT → READY_FOR_REVIEW → APPROVED → PUBLISHING → PUBLISHED

Alternative terminal or holding states:
REJECTED, NEEDS_REVISION, EXPIRED, PUBLISH_FAILED, BLOCKED.

Approval requirements:
- authenticated AIVAULT user;
- linked platform account with required official permissions;
- immutable draft version and SHA-256 content hash;
- exact destination URL and platform object ID where available;
- exact account identity;
- explicit user approval;
- unexpired and unconsumed approval record;
- platform quota and local rate-limit checks;
- atomic one-time publication claim.

Any edit to the text, destination, platform, or account invalidates approval. A retry must use an idempotency key and must not blindly send a duplicate comment after an uncertain platform response. No approval means no publication.

## 9. Proposed data model (not migrated)

- public_affairs_tasks: owner, instruction, topic_domain, geography, date_range, source_scope, platform_scope, exclusions, status.
- public_affairs_sources: task, canonical_url, platform, title, author_label, published_at, retrieved_at, excerpt, retrieval_method, content_hash, access_status.
- public_affairs_claims: source, claim_text, claim_type, verification_status, confidence_basis, reviewer_notes.
- public_affairs_evidence: claim, source, excerpt, locator, captured_at.
- public_affairs_analyses: task, domain, timeline, viewpoints, impact_analysis, unknowns, version.
- public_comment_drafts: source, destination, platform, account_ref, content, content_hash, version, status.
- public_comment_approvals: draft, owner, content_hash, destination_hash, account_ref, approved_at, expires_at, consumed_at, idempotency_key.
- public_comment_publications: approval, platform, external_object_id, permalink, status, response_metadata, created_at.
- public_affairs_audit_events: actor, event_type, entity_id, event_payload, created_at.

All tables require owner-scoped RLS. Approval consumption and publication claim must be atomic. Do not use broad authenticated ALL policies. This is a design proposal only; no production schema has been changed.

## 10. Platform connectors

- Threads: official Meta Threads API only, subject to app registration, OAuth, permissions, App Review/advanced access, quotas, and live tests.
- Other platforms: evaluate each official API, terms, and publication permissions independently.
- No unofficial session-cookie automation, CAPTCHA bypass, scraping workarounds, or unauthorized posting.
- If an API does not permit search or replies, provide a source link and copy-ready draft for manual use; do not pretend it is connected.

## 11. Free-first and cost controls

- No paid LLM, search API, scraping API, or publisher is activated by default.
- Use existing authorized/free resources only after checking quotas and capabilities.
- ChatGPT's own browsing is not a production API for AIVAULT.
- Search, analysis, and publication are separate services.
- Block paid providers unless the owner explicitly enables them.
- Show provider usage and limits where available.
- Do not dispatch 100,000 workers per task; use bounded concurrency and quotas.

## 12. Delivery phases and acceptance

Phase A — General current-affairs workbench:
- User can define any topic domain or custom topic.
- Candidate sources can be added and categorized.
- UI distinguishes facts, attributed claims, analysis, viewpoints, and unknowns.
- Optional specialist review does not dominate the workflow.
- No publication endpoint is enabled.

Phase B — Read-only discovery and evidence:
- Integrate permitted free/authorized source adapters.
- Capture canonical metadata and evidence provenance.
- Unsupported sites provide link/manual intake, not unauthorized scraping.
- Every claim is source-linked or marked NOT VERIFIED.

Phase C — Approval ledger:
- Add owner-scoped schema and server-side approval/rejection.
- Test wrong owner, edited draft, changed destination/account, expired approval, duplicate consumption, and replay.
- Concurrent duplicate requests result in at most one publication claim.

Phase D — Threads connector:
- User-controlled Meta app and OAuth setup.
- Request only necessary scopes.
- Implement keyword search and replies only after required access is granted.
- Verify one user-approved test reply and external permalink.
- Keep manual-copy fallback until all gates pass.

Phase E — Additional platforms and scale:
- Add connectors one at a time after terms/API review.
- Scale the collaboration pool only after measuring model execution, compute, quotas, and cost.

## 13. Current implementation status

- Branch: feat/public-legal-comment-review-v1 (branch name retained to avoid destructive branch churn).
- PR #122: draft, open, unmerged.
- General current-affairs product definition: being updated in this branch.
- Workbench: front-end prototype only; no live search, AI inference, database persistence, or external publishing.
- Source intake: manual URL only; page content is not fetched by the prototype.
- Database schema: proposal only, NOT MIGRATED.
- Edge Functions: NOT DEPLOYED.
- Threads app/OAuth/advanced access: NOT CONFIGURED / NOT VERIFIED.
- Live API tests: NOT RUN.
- Existing AIVAULT pages, production database, secrets, paid APIs, and second base: unchanged.
