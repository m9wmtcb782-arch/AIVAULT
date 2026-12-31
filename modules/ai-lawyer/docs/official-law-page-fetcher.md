# Official law page bounded fetcher

## Scope

The backend module official-law-page-fetcher.mjs fetches one official Taiwan law page using a PCode. It is separate from general Dark Star chat and does not write to Supabase.

## Security controls

- Accepts a PCode only; callers cannot supply an arbitrary URL.
- Constructs HTTPS URL on law.moj.gov.tw and the fixed LawClass/LawAll.aspx path.
- Uses GET, rejects redirects, omits credentials/cookies, and sends no user-provided headers.
- Requires the final response URL to remain on the exact official host/path and same PCode.
- Requires HTML/XHTML content type, HTTP 200, and a response body no larger than 2 MiB.
- Applies an 8-second default timeout, with bounded caller overrides.
- Returns generic network failure codes and does not expose raw exception details.

## Output and limits

The function returns the bounded HTML, retrieval timestamp, URL, byte length, and parsed=false. It does not extract visible text, parse DOM, follow history links, download attachments, or determine legal effect.

The existing parseOfficialLawPageText remains a separate text parser. A future extraction adapter must be based on verified official DOM structure and fixtures before the fetcher output is connected to it.

## Verification status

Eleven fetcher tests cover PCode validation, fixed URL construction, omitted credentials, redirect/final URL constraints, content type, status, size limits, timeout and network errors. They are NOT VERIFIED until executed in a matching Node runtime or CI. The current GitHub Actions workflow is the digital-human asset installation workflow and does not execute these tests.

No live official HTTP request has been performed by this implementation. Live fetch is NOT VERIFIED.
