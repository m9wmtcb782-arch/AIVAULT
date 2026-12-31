import test from "node:test";
import assert from "node:assert/strict";
import { extractOfficialLawPageText } from "../backend/official-law-page-html-extractor.mjs";

test("extracts visible text and preserves block line boundaries", () => {
  const result = extractOfficialLawPageText(
    "<html><head><title>ignore title</title></head><body><h1>法規名稱：民法</h1><p>修正日期：民國 115 年 08 月 17 日</p></body></html>"
  );
  assert.equal(result.ok, true);
  assert.match(result.text, /法規名稱：民法/);
  assert.match(result.text, /修正日期：民國 115 年 08 月 17 日/);
  assert.doesNotMatch(result.text, /ignore title/);
});

test("drops scripts, styles, SVG and comments", () => {
  const result = extractOfficialLawPageText(
    "<body><!-- private comment --><script>steal()</script><style>.x{}</style><svg>icon text</svg><p>第 1 條</p></body>"
  );
  assert.equal(result.ok, true);
  assert.equal(result.text, "第 1 條");
});

test("drops hidden, aria-hidden and inline display none content", () => {
  const result = extractOfficialLawPageText(
    '<body><p hidden>hidden A</p><p aria-hidden="true">hidden B</p><p style="display:none">hidden C</p><p>visible</p></body>'
  );
  assert.equal(result.text, "visible");
});

test("decodes common named and numeric HTML entities", () => {
  const result = extractOfficialLawPageText("<p>民法&nbsp;第 1 條 &amp; 第 2 條 &#x4E2D; &#20013;</p>");
  assert.equal(result.text, "民法 第 1 條 & 第 2 條 中 中");
});

test("does not mistake less-than text for a tag", () => {
  const result = extractOfficialLawPageText("<p>條件 a < b 且 c > d</p>");
  assert.equal(result.ok, true);
  assert.match(result.text, /條件 a/);
});

test("rejects empty or script-only documents", () => {
  assert.equal(extractOfficialLawPageText("").error, "EMPTY_HTML");
  assert.equal(extractOfficialLawPageText("<script>only()</script>").error, "NO_VISIBLE_TEXT");
});

test("rejects HTML beyond the configured limit", () => {
  const result = extractOfficialLawPageText("<p>" + "x".repeat(2048) + "</p>", { maxChars: 1024 });
  assert.equal(result.error, "HTML_TOO_LARGE");
});

test("rejects invalid size limits", () => {
  const result = extractOfficialLawPageText("<p>text</p>", { maxChars: 100 });
  assert.equal(result.error, "INVALID_SIZE_LIMIT");
});

test("does not expose text from template or iframe content", () => {
  const result = extractOfficialLawPageText(
    "<body><template>template secret</template><iframe>frame secret</iframe><p>法條</p></body>"
  );
  assert.equal(result.text, "法條");
});

test("returns explicit approximation limitations", () => {
  const result = extractOfficialLawPageText("<p>第 1 條</p>");
  assert.equal(result.source, "HTML_VISIBLE_TEXT_APPROXIMATION");
  assert.ok(result.limitations.length >= 3);
});
