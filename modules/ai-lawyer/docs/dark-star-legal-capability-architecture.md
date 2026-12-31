# Dark Star Legal Capability Architecture

Status: PARTIALLY IMPLEMENTED — deterministic frontend routing hints exist in the isolated legal workspace; model-driven routing and backend retrieval orchestration are NOT IMPLEMENTED.

## Product decision

AIVAULT has one Dark Star assistant identity. The legal workspace adds specialist legal capabilities to that assistant; it does not introduce a separate AI Lawyer character. Dark Star's existing general-chat pages and runtime remain unchanged.

## Request flow

1. Receive the user's question in the legal workspace.
2. Detect jurisdiction and applicable date when supplied; otherwise use Taiwan as the workspace default and disclose that assumption.
3. Classify one or more legal domains with confidence and evidence.
4. Select only the required legal retrieval/reasoning routes.
5. Retrieve approved statutes, regulations, judgments, interpretations, and other authorized legal sources with version metadata.
6. Analyze facts and legal issues; distinguish governing rules, application, counterarguments, and uncertainty.
7. Verify every citation against retrieved source metadata.
8. Return one coherent answer as Dark Star, with source links and verification labels.

## Initial legal skill catalogue

- Constitutional and administrative law
- Civil law and civil procedure
- Criminal law and criminal procedure
- Enforcement and compulsory execution
- Tax and fiscal law
- Commercial, company, and securities law
- Labor and social law
- Intellectual property
- International and comparative law
- Judgment and precedent research
- Litigation strategy and adversarial argument review

These are skill labels for routing, not independent personas. A question may activate several skills. Example: a tax dispute involving an administrative sanction may require tax law, administrative law, and administrative litigation.

## Routing policy

- Use multi-label classification, not a single forced category.
- Keep the classifier separate from legal conclusions; a route label is not proof that a legal rule applies.
- Low-confidence classification: ask a short clarification or retrieve conservatively from plausible domains.
- Mixed-domain question: retrieve in parallel, then synthesize without duplicating or contradicting the same source.
- No source found: say NOT VERIFIED; do not fabricate law numbers, judgment numbers, quotations, dates, or holdings.
- Always check the law version effective on the relevant date.
- Separate user-provided facts from verified public legal sources and model inference.
- Confidential case facts must never be sent to public-search routes. Apply the existing confidentiality gate before every route.

## Isolation contract

- General Dark Star chat: no legal router activation by default; no change to its prompt, memory, voice session, or Edge Function.
- Legal workspace: same Dark Star identity and avatar, but its own legal skill routing, legal retrieval context, case/session boundary, and consent state.
- No cross-user case memory. No automatic transfer of case facts into general Dark Star memory.
- A shared visual identity does not imply a shared provider session or shared conversation transcript.

## Implementation sequence

1. Preserve the current PR #548 avatar change and reframe the page as Dark Star's legal workspace.
2. [PARTIAL] Add a pure, deterministic frontend routing module and unit tests. Current implementation only displays local routing hints; it does not yet dispatch backend retrieval calls because the backend request contract is unverified.
3. Add multi-domain retrieval orchestration only after each backend route's request/response contract is confirmed.
4. Add source/version verification and refusal behavior for missing or conflicting evidence.
5. Integrate an isolated legal live-voice adapter only after zero-cost eligibility, billing prevention, provider data-use terms, and privacy controls are verified.
6. Run cross-page regression tests to prove general Dark Star chat is unchanged, plus legal-workspace tests on desktop and iPhone Safari.

## Acceptance criteria

- The assistant always identifies as Dark Star; there is no second AI Lawyer persona.
- Non-legal Dark Star pages behave exactly as before.
- Legal questions automatically select one or more relevant skills after the routing module is implemented and tested.
- A mixed-domain question can retrieve more than one domain.
- Legal answers cite verifiable sources and applicable versions.
- Missing evidence and uncertain classifications are explicitly disclosed.
- Confidentiality checks block confidential facts from public search.
- Legal case context remains isolated from general chat and other users.
- No paid provider path, trial, or unverified free tier is activated.
- No merge or deployment occurs without explicit authorization.

## Current status

- PR #548 currently changes the AI Lawyer page to display the existing Dark Star female GLB avatar.
- Deterministic multi-domain keyword router: IMPLEMENTED IN PR SOURCE; automated test execution NOT VERIFIED.
- Model-driven intent classification: NOT IMPLEMENTED.
- Backend dispatch using routing metadata: BLOCKED pending confirmed API schema.
- Backend legal retrieval availability: route contracts exist in frontend source, but each live backend capability must be independently verified.
- General-chat cross-page regression: NOT RUN.
- Live voice provider eligibility and privacy: NOT VERIFIED.
