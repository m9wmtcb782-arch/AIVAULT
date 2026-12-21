# AIVAULT Public Affairs Source Registry V1

This registry records the access posture for each publisher. A source being listed does not mean its content is automatically accessible or licensed for reuse.

## 中時新聞網（China Times）

- Source ID: `chinatimes_news`
- Canonical domain: `chinatimes.com`
- Display name: 中時新聞網
- Registry status: `AUTHORIZATION_REQUIRED`
- Automated retrieval: `DISABLED`
- Permitted intake before authorization: user-supplied public URL, title, and a limited excerpt the user is authorized to provide.
- Evidence provenance: `user_input` for manually supplied text; URL metadata alone is not evidence of article-body access.
- Full-text storage, indexing, AI knowledge-base ingestion, model training, crawling, scraping, and automated monitoring: prohibited unless prior written permission or a verified licensed interface expressly covers the intended use.
- Access-control handling: never bypass 403, Cloudflare, CAPTCHA, login, IP restrictions, or other technical controls.
- Cross-checking: independently verify factual claims against permitted primary sources and other authorized reporting; disclose that the China Times article body was not accessed when applicable.
- Activation gate: record the permission scope, allowed fields, retention/reuse conditions, rate limits, attribution requirements, and technical interface before enabling an adapter.

## Registry rules

1. Registry status and adapter runtime status are separate. A listed source may remain unavailable for automated access.
2. Never infer permission from public visibility, a historical RSS reference, or a successful browser view.
3. Never silently replace inaccessible source content with another article while presenting it as the original source.
4. Preserve publication time, retrieval time, and user-submission time as distinct fields.
5. No paid service is enabled by this registry. Any paid provider requires separate explicit owner authorization.

## Implementation status

- Registry specification: ADDED.
- China Times automated adapter: NOT IMPLEMENTED / DISABLED.
- Manual URL and excerpt intake: prototype UI only; current-page memory, not persistent storage.
- Publisher permission: NOT VERIFIED.
- Production database, Edge Functions, secrets, and deployment: unchanged.
