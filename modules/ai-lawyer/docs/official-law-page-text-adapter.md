# Official Taiwan law page text adapter

## Purpose

`official-law-page-text-parser.mjs` parses visible text already obtained from an official `law.moj.gov.tw/LawClass/LawAll.aspx` page. It is a conservative text adapter, not a network client or HTML scraper.

## Verified source structure

The official page visibly exposes:
- `法規名稱`: title;
- `修正日期`: amendment date;
- `法規類別`: category path;\n- `公布日期` or `修正日期`: the applicable date field;\n- `生效狀態`: explicit notes when a statute is partially or not yet effective;
- article headings such as `第 1 條` followed by article text;
- a page footer `法規整編資料截止日`;
- a visible `沿革` tab/link, which is not itself the history content.

The official page states that the national law database updates on Fridays; laws and orders promulgated during the current week are posted the following Friday after editorial compilation. Each page's own compilation cutoff date must still be recorded.

## Parser contract

`parseOfficialLawPageText(text, { retrievedAt })` returns normalized metadata and article text. Dates are parsed through the existing Taiwan official date helper. Missing or malformed dates remain `null`.

Effective status is populated only when an explicit `生效狀態`, `有效狀態`, or `法規狀態` field exists in the supplied text. Words such as 「廢止」 inside an article must not be mistaken for the status of the whole law.

## Deliberate limits

- No HTTP request, DOM parsing, selector, cookie, or browser automation is implemented.
- No history/version records are fabricated from the presence of a history tab.
- No legal effect is inferred when the page does not explicitly state it.
- The text parser is not a substitute for the official gazette or the responsible agency's promulgated text.
- The parser output has not been cross-checked against the official ZIP/XML bulk datasets.
- Automated page extraction, pagination, hyphenated article numbering is supported; article subparagraph parsing, attachments, and historical version ingestion remain NOT IMPLEMENTED.

## Verification

Seven Node test cases were added in `tests/official-law-page-text-parser.test.mjs`. They are NOT VERIFIED until executed in the repository CI or a matching Node runtime. No test pass is claimed.
