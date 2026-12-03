# Threads Connector V1 — Official API Contract

This document describes one optional publishing/discovery connector for the broader AIVAULT AI Public Affairs Commentary Platform. The product itself is not limited to legal topics or Threads. Re-check Meta's official documentation before implementation because permissions, endpoints, and limits can change.

## Role in the product

Threads is one possible public-discussion source and publication destination. It is not the only target platform. The main workflow covers current affairs and public issues across news, policy, economy, education, technology, social affairs, justice, international affairs, and custom topics.

## Discovery

Official keyword search:
- Endpoint: GET /keyword_search.
- Required permissions: threads_basic and threads_keyword_search.
- The API can search public Threads media by keyword or topic tag.
- Without advanced access approval for threads_keyword_search, results are limited to posts owned by the authenticated user; public posts are searchable after approval.
- Maximum: 2,200 keyword queries per user in a rolling 24-hour period. Empty-result queries do not count. Repeated searches for the same keyword still count.
- Maximum results per request: 100.
- Supports TOP / RECENT, KEYWORD / TAG, media type, since/until, author_username.
- Public post interactions such as replying to a post are subject to documented permissions and eligibility.

## Replying

Official create-replies documentation:
- Required permissions: threads_basic, threads_content_publish, threads_manage_replies.
- For replying to a post not owned by the authenticated user, the app must also have threads_keyword_search or threads_manage_mentions.
- Advanced access for threads_content_publish is required to publish on behalf of users other than app testers.
- Reply creation is a two-step flow: POST /me/threads with reply_to_id to create a reply container, then POST /{threads-user-id}/threads_publish with creation_id to publish it.
- Meta's guide says to allow about 30 seconds for the media pipeline before publishing; implementation should poll the documented container status endpoint if available rather than blindly retrying.
- Maximum: 1,000 replies per Threads profile in a rolling 24-hour period.

## Mandatory approval gate

The application must not publish immediately after an AI draft is generated. The server must require:
- a signed-in AIVAULT user;
- a linked Threads account with relevant scopes;
- an immutable draft version and SHA-256 content hash;
- exact destination Threads post ID and permalink;
- exact account identity;
- explicit approval by the same AIVAULT user;
- unexpired, unconsumed approval record;
- platform quota check and local rate limit;
- one-time atomic publication claim;
- successful platform response with external reply ID.

If text, destination, platform, or linked account changes after approval, invalidate approval and require a new one. Uncertain network outcomes must be reconciled before retrying to avoid duplicate replies.

## Operational and integrity requirements

- API host in current Meta documentation: graph.threads.com or graph.threads.net.
- Respect Meta per-app/per-user rolling rate limits and reply quotas; read the current publishing-limit endpoint before sending.
- Never store access tokens in browser storage or source control. Store encrypted server-side and request minimum scopes.
- App registration, OAuth redirect configuration, tester setup, app review/advanced access, and token lifecycle must be completed by the account owner.
- No unofficial browser automation, session-cookie reuse, CAPTCHA bypass, scraping workaround, fake identities, spam, flooding, or artificial consensus.
- If public search or replies are not authorized, provide link/manual intake or copy-ready draft only.

## Primary Meta sources

- Threads API overview: https://developers.facebook.com/documentation/threads/overview
- Keyword and topic tag search: https://developers.facebook.com/documentation/threads/keyword-search
- Create replies: https://developers.facebook.com/documentation/threads/retrieve-and-manage-replies/create-replies
- Reply management: https://developers.facebook.com/documentation/threads/reply-management

## Status

- Documentation reviewed previously: CONFIRMED as of 2026-12-04; re-check before implementation.
- Meta app created: NOT VERIFIED.
- OAuth client credentials configured: NOT CONFIGURED.
- Public keyword-search advanced access: NOT VERIFIED.
- Reply publishing advanced access: NOT VERIFIED.
- AIVAULT connector implementation: NOT STARTED.
- Live API test: NOT RUN.
