# Official law page fetch, extraction and parsing pipeline

## Scope

The isolated backend pipeline is composed of:
- official-law-page-fetcher.mjs: fetches one official Taiwan law page using a PCode;
- official-law-page-html-extractor.mjs: conservatively converts bounded HTML into approximate visible text;
- official-law-page-text-parser.mjs: parses recognized legal metadata and article headings;
- official-law-page-pipeline.mjs: orchestrates those three stages and preserves source provenance.

It is not wired to the general Dark Star chat, voice session, or user-facing AI Lawyer page. It performs no Supabase writes.

## Fetch security controls

- Accepts a PCode only; callers cannot supply an arbitrary URL.
- Constructs HTTPS URL on law.moj.gov.tw and the fixed LawClass/LawAll.aspx path.
- Uses GET, rejects redirects, omits credentials/cookies, and sends no user-provided headers.
- Requires the final response URL to remain on the exact official host/path and same PCode.
- Requires HTML/XHTML content type, HTTP 200, and a response body no larger than 2 MiB.
- Applies an 8-second default timeout, with bounded caller overrides.
- Returns generic network failure codes and does not expose raw exception details.

## HTML extraction behavior

- Removes comments and non-visible/active-content containers such as script, style, SVG, template and iframe.
- Skips elements with hidden, aria-hidden=true, inline display:none, or inline visibility:hidden.
- Decodes common named and numeric entities and preserves common block boundaries.
- Enforces an HTML character limit.
- Does not execute JavaScript or load external CSS/resources.

This is a generic tokenizer, not a DOM implementation or a verified map of the official portal's page selectors. It cannot detect content hidden only by external CSS, dynamically rendered content, or every browser parsing edge case.

## Pipeline output and limits

The pipeline returns source ID, PCode, fixed official URL, retrieval timestamp, response byte count, extracted character count, parsed metadata/articles and explicit limitations. It does not return or persist the raw HTML.

It does not follow history links, download attachments, ingest historical versions, query related sub-laws, or determine legal effect. It does not prove that a page is the latest official version. The page's compilation cutoff date and retrieval time must be considered separately.

## Verification status

Test files currently cover:
- 11 bounded-fetcher cases;
- 10 HTML-extractor cases;
- 3 pipeline cases;
- 9 visible-text parser cases.

All are NOT VERIFIED until executed in a matching Node runtime or CI. The current GitHub Actions workflow is the digital-human asset installation workflow and does not execute these tests.

No live official HTTP request has been performed by this implementation. The pipeline is code-complete as an isolated prototype, but live fetch, official-page fixture matching, and extraction completeness are NOT VERIFIED.
