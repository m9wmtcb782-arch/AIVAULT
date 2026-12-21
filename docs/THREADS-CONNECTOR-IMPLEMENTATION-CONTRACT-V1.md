# Threads Connector Implementation Contract V1

Status: DESIGN CONFIRMED / IMPLEMENTATION NOT STARTED
Repository: AIVAULT first base only
Publication policy: APPROVE_BEFORE_PUBLISH
Cost policy: free-first; no paid provider or API without explicit approval

## 1. Purpose

Connect AIVAULT to the official Threads API so the owner can:
- provide a specific public Threads post for analysis;
- optionally discover public posts through API capabilities available to the authorized app;
- generate one-sentence or short original commentary (normally 2–4 sentences);
- review the exact comment and exact target;
- publish only after explicit approval.

This connector is for the owner's authentic account. It is not a multi-account engagement farm.

## 2. Separate permissions by operation

Do not treat reading, publishing a standalone post, and replying to another user's post as the same permission.

- `threads_basic`: baseline account authorization.
- `threads_content_publish`: publishing content to the authorized Threads profile.
- `threads_manage_replies`: reply-management operations; required for reply operations where specified by Meta.
- `threads_read_replies`: reading reply/conversation data where supported.
- `threads_keyword_search`: only if the current Meta app/API documentation makes this permission available to the app and it is needed for public-post discovery.

The exact permission set must be rechecked against Meta's current developer documentation and the actual endpoint before implementation. Do not request broad scopes “just in case”.

A successful standalone post API test does NOT prove that replying to another person's post is supported. Replying requires a supported target-post identifier, the applicable reply endpoint, and the required permissions. If Meta does not grant the needed capability, fall back to copy/open handoff.

## 3. Required Meta setup

Owner performs the account-side setup:
1. Create a Meta developer app with the Threads API use case.
2. Configure the exact AIVAULT OAuth redirect URI.
3. Add the owner as an app role / Threads tester while the app is in development.
4. Enable only the scopes required for the test operation.
5. Authorize the Threads account through Meta OAuth.
6. Verify the granted scopes and token status using Meta's token debugging flow.

No credentials or tokens are to be pasted into a public issue, source file, browser JavaScript, or chat transcript.

## 4. Secret and token handling

- Threads App Secret and access tokens must stay server-side.
- Browser code must never receive the App Secret.
- Store tokens only in an approved server-side secret store after the owner explicitly authorizes the storage design.
- Do not write tokens to logs, analytics, client storage, source control, or error messages.
- Implement OAuth state validation, redirect URI exact matching, token expiry/refresh handling, and revocation handling.
- No production secrets, Supabase schema, RLS, or Edge Functions are changed by this specification.

## 5. Approval-bound publishing

Every attempted external reply must be bound to:
- authenticated owner account ID;
- exact target post URL and API post ID;
- exact final comment text and content hash;
- evidence/source bundle and analysis status;
- explicit owner approval timestamp;
- API operation type and result.

Any change to the comment text, target post, or account invalidates the approval and requires re-approval.

The default flow remains:
1. analyze;
2. draft one sentence or 2–4 sentence short comment;
3. show sources and uncertainty;
4. owner approves exact text and target;
5. publish via official API only if capability and permission are verified;
6. store returned post/reply ID and result.

If API reply publishing is unavailable, use copy-comment + open-target. Never simulate success.

## 6. Discovery and source boundaries

- User-specified Threads URLs are supported as references.
- Automated discovery must use an official API capability and its documented scope, not undocumented web endpoints or scraping.
- Do not bypass login, CAPTCHA, rate limits, access controls, or platform restrictions.
- Do not collect private posts or non-public account data without authorization.
- Deduplicate candidate posts and apply bounded query/rate controls.
- Do not auto-reply to every discovered post. The user chooses targets, and every reply requires approval.

## 7. Short-comment generation contract

The composer supports:
- `ONE_SENTENCE`: one concise sentence;
- `SHORT`: normally 2–4 sentences;
- `CUSTOM`: user-defined length.

A comment must be relevant to the actual target content, independently worded, evidence-aware, and non-repetitive. If the source content cannot be read or verified, the engine must say so and must not invent a comment about unseen content.

## 8. Acceptance criteria

- [ ] OAuth completes with the owner's Threads test account.
- [ ] App shows the actual granted scopes; missing scopes block the operation.
- [ ] Server-side token handling; no secret in frontend bundle or logs.
- [ ] Read/discovery capability tested separately from publish/reply capability.
- [ ] One-sentence and short-comment generation tested against supplied source content.
- [ ] Exact-target and exact-text approval required before every API write.
- [ ] API success/failure is reported from the actual response, never inferred.
- [ ] If reply API is unavailable, copy/open handoff remains usable.
- [ ] No automated bulk replies, fake accounts, impersonation, or engagement manipulation.

## 9. Current status

CONFIRMED:
- Workbench has Threads target selection, one-sentence/short-comment length selection, target URL validation, copy-comment, and open-target handoff.
- Meta's official Threads API collection documents Meta app setup, OAuth authorization, access tokens, and relevant scopes.

NOT VERIFIED:
- AIVAULT Meta app exists or is configured.
- Owner's Threads account is connected.
- Any OAuth redirect URI, app secret, or token exists.
- The exact API permissions available to this app for replying to another user's post.
- Threads API calls have been tested from AIVAULT.

NOT IMPLEMENTED:
- OAuth callback and token storage.
- Official public-post discovery adapter.
- Reply endpoint integration.
- Approval ledger and publish result ledger.

No production deployment, no paid API, no database/RLS/Edge Function/secrets change, and no second-base modification.
