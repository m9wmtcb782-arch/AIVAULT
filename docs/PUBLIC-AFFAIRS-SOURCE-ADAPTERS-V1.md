# Public Affairs Source Adapters V1

## Purpose

Define the read-only discovery and evidence-intake boundary for AIVAULT's AI Public Affairs Commentary Platform. This layer gathers source material for research only. It does not publish comments and does not bypass website access controls.

## Adapter priority (free-first)

1. User-supplied public URL and user-pasted excerpt/text.
2. Official RSS/Atom feeds published by news organizations, public institutions, and other publishers.
3. Official open-data and government APIs with documented public access.
4. Official platform APIs, including Threads, only after account setup and required permissions.
5. Other public web pages only when the site's terms and access method permit retrieval.

A source being publicly viewable in a browser does not automatically grant permission for automated bulk collection or reuse. If permission or technical access is unclear, keep a link and ask the user to paste the relevant excerpt. Do not use session cookies, CAPTCHA bypass, stealth scraping, or undocumented endpoints.

## Normalized adapter contract

Every adapter should return the same normalized envelope:

- adapter_id: stable connector identifier.
- source_type: user_url, rss, atom, official_api, platform_api, or permitted_web.
- platform: source platform name.
- canonical_url: normalized public URL.
- source_object_id: provider object ID where available.
- title: source title, if available.
- author_label: public author/page label only where permitted.
- published_at: source publication timestamp, nullable.
- updated_at: source update timestamp, nullable.
- retrieved_at: server retrieval timestamp.
- excerpt: short source excerpt; do not store full articles by default.
- language: detected or provider-declared language, nullable.
- content_hash: SHA-256 of the exact captured excerpt/content version.
- retrieval_method: documented API, RSS/Atom, user-supplied, or permitted page fetch.
- access_status: retrieved, partial, user_input_required, forbidden, unavailable, rate_limited, parse_error, or not_attempted.
- rights_note: terms/permission reference or reason retrieval was limited.
- provenance: request URL, final URL, provider response ID, and relevant response metadata.

Never invent unavailable metadata. Keep nulls null and distinguish source publication time from retrieval time.

## Claim-level evidence

Do not treat a retrieved page as proof that every statement in it is true. The analysis pipeline should extract individual claims and link each claim to one or more evidence records.

Claim labels:
- VERIFIED: supported by reliable primary or corroborated evidence.
- ATTRIBUTED: a named person, organization, or report said it; not independently established.
- DISPUTED: material sources conflict.
- NOT_VERIFIED: evidence is insufficient.
- OUTDATED: once accurate but no longer current.
- OPINION: viewpoint or interpretation, not a factual assertion.

Evidence records should preserve:
- claim_id;
- source_id;
- exact supporting excerpt;
- page locator or timestamp, if available;
- captured_at;
- content_hash;
- reviewer status and notes.

## Safe retrieval requirements

Any server-side fetcher must:
- allow only http/https;
- reject localhost, private, link-local, loopback, multicast, and reserved IP ranges;
- resolve and validate DNS at connection time and after every redirect;
- re-check each redirect destination to prevent SSRF;
- block credentials in URLs and unsupported ports;
- apply strict connection/read timeouts and response-size limits;
- accept only expected text/feed/JSON content types;
- avoid executing scripts or downloading active content;
- use a descriptive user agent and obey publisher terms and rate limits;
- cache with bounded TTL and deduplicate canonical URLs;
- avoid collecting personal/sensitive information not needed for the task;
- log retrieval status without exposing secrets or access tokens.

The browser workbench must not fetch arbitrary URLs directly as a workaround for CORS or platform restrictions. Fetching belongs in a controlled server-side adapter after security review.

## Rate and workload controls

- Start with a small user-selected candidate limit per task.
- Deduplicate by canonical URL and content hash.
- Use bounded concurrency, per-domain rate limits, retry backoff, and provider quotas.
- Do not fan out one task to 100,000 workers.
- Keep failed/blocked sources visible with their exact status; never silently substitute fabricated content.
- Paid APIs remain blocked unless the owner explicitly authorizes them.

## Source-specific behavior

### User-provided URL
Store the URL and optional title as a candidate. If automated retrieval is not permitted or fails, request a pasted excerpt or file. The URL itself is not evidence of page contents.

### RSS / Atom
Parse feed metadata and item links. Feed excerpts may be incomplete; retain the feed URL and link to the publisher's canonical article. Do not assume a feed's short description is the complete article.

### Government / open-data API
Prefer official API documentation and primary datasets. Record dataset version, query parameters, retrieval timestamp, and license/terms where available.

### China Times / 中時新聞網

- Registry status: AUTHORIZATION_REQUIRED.
- Automated page retrieval, crawling, monitoring, text extraction, indexing, or bulk collection is DISABLED unless the publisher grants written permission or an applicable official licensed interface is verified.
- A public article URL may be stored as a user-supplied reference only. The URL itself is not evidence that the article body was retrieved or read.
- The user may manually provide a title and a limited excerpt they are authorized to share. Mark the excerpt provenance as user_input; do not attribute it to an automated fetch.
- Research may cross-check the user's supplied claims against independently accessible primary sources and other permitted reporting. Clearly state when the China Times article body itself was not accessed.
- Do not bypass 403 responses, Cloudflare, CAPTCHA, login walls, IP restrictions, or other access controls. Do not use undocumented RSS endpoints or historical feed URLs as proof of current authorization.
- Reassess the adapter only after written permission or a currently documented official feed/API and its reuse conditions have been verified.

### Threads
Use the official Meta API only after required app permissions and advanced access are granted. Without access, do not scrape public Threads pages or simulate a connected search. Keep manual URL intake available.

### Other social platforms
Add one connector at a time after official API and terms review. If the platform does not authorize the desired discovery or reply action, support research links and manual copy only.

## Acceptance tests for read-only intake

1. User-supplied URL is stored as a candidate without claiming its content was fetched.
2. RSS/Atom item produces canonical URL, source timestamp, retrieval timestamp, and excerpt when available.
3. Duplicate canonical URLs are deduplicated.
4. Redirect to localhost/private IP is blocked.
5. Redirect chain is validated at every hop.
6. Timeout, 403, 429, unsupported content type, malformed feed, and oversized response each produce distinct status.
7. Missing publication time remains null; retrieval time is not substituted.
8. Every extracted factual claim links to evidence or is marked NOT_VERIFIED.
9. No adapter can invoke a publication action.
10. No paid API is called unless explicitly enabled by the owner.

## Related implementation documents

- China Times authorization request draft: `docs/CHINATIMES-AUTHORIZATION-REQUEST-V1.md`. This is an unsent application draft, not evidence of permission.
- Free-first RSS ingestion Phase 1: `docs/FREE-SOURCE-INGESTION-PHASE-1.md`. CNA is a candidate only; current terms and AIVAULT's intended use require review before activation.

## Implementation status

- Contract: specified in this document.
- RSS/Atom adapter: NOT IMPLEMENTED.
- Government API adapters: NOT IMPLEMENTED.
- Threads API adapter: NOT IMPLEMENTED; Meta access NOT CONFIGURED / NOT VERIFIED.
- Generic permitted-page fetcher: NOT IMPLEMENTED.
- SSRF and retrieval-security tests: NOT RUN.
- Production database or Edge Function changes: NONE.
- Production deployment: NONE.
