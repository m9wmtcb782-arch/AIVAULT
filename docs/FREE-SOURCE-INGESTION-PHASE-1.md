# Free-first public source ingestion — Phase 1

## Goal

Move from the static workbench prototype toward a small, auditable, read-only source intake service. This phase does not publish comments and does not attempt 100,000-worker fan-out.

## First candidate: Central News Agency RSS

- Candidate source: Central News Agency (CNA) official RSS directory.
- Official RSS information page: https://www.cna.com.tw/about/rss.aspx
- Initial scope: feed item title, canonical article URL, publication timestamp, and only the description/lead fields actually supplied by the feed.
- Do not infer that RSS permission includes full article text, image reuse, republication, AI training, or commercial use.
- Before production use, re-check the current RSS page and terms, record the permitted use, attribution, rate limits, and any non-commercial restrictions in the source registry.
- If the intended AIVAULT use falls outside the stated terms, request separate written permission or leave the adapter disabled.

## Phase 1 implementation boundary

1. Implement a server-side RSS/Atom parser for a short allowlist of reviewed feed URLs.
2. Do not fetch arbitrary URLs supplied by the browser from the parser's privileged network context.
3. Validate scheme, DNS results, redirects, destination IPs, response content type, response size, and timeout.
4. Apply per-domain request limits, bounded concurrency, cache TTL, and canonical URL deduplication.
5. Store only allowed metadata and feed excerpts; no full article fetch in Phase 1.
6. Record source ID, feed URL, canonical article URL, published_at, retrieved_at, exact captured fields, content hash, terms reference, and retrieval status.
7. Display missing publication time as unknown; never substitute retrieval time.
8. Preserve provenance so a user can distinguish publisher feed content from user-pasted text.
9. The analysis stage may use only the captured fields and independently authorized evidence. It must not imply that the full article was read.
10. No publication API, Threads reply, paid API, model training, or full-text archive is included.

## Security and acceptance tests

- Reject localhost, private, loopback, link-local, multicast, and reserved IP destinations.
- Revalidate every redirect destination.
- Distinguish 403, 404, 429, timeout, malformed XML, unsupported content type, and oversized response.
- Verify XML parsing is non-networked and does not resolve external entities.
- Deduplicate canonical URLs and identical content hashes.
- Enforce configured per-domain rate limits and cache TTL.
- Confirm feed item metadata is displayed with its source and retrieval timestamp.
- Confirm no full article fetch is made.
- Confirm no publishing operation is reachable from this adapter.
- Confirm paid services remain disabled.

## Activation gates

- [ ] Current publisher terms and feed scope reviewed and recorded.
- [ ] AIVAULT intended use checked against non-commercial / commercial limitations.
- [ ] Backend implementation reviewed for SSRF and XML parser safety.
- [ ] Automated tests pass in a test environment.
- [ ] Owner reviews source display, attribution, and retention behavior.
- [ ] Explicit approval before production deployment.

## Current status

- Specification: ADDED.
- RSS adapter code: NOT IMPLEMENTED.
- Production database / Edge Functions: NOT CHANGED.
- Production deployment: NOT PERFORMED.
- CNA permission fit for AIVAULT's final operating model: REQUIRES REVIEW.
- China Times permission: AUTHORIZATION_REQUIRED; see docs/CHINATIMES-AUTHORIZATION-REQUEST-V1.md.
