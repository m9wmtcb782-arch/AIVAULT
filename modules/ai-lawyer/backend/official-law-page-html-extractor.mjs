/**
 * Conservative HTML-to-visible-text adapter for official law pages.
 *
 * This is deliberately not a DOM selector map. It tokenizes bounded HTML,
 * drops non-visible/active-content elements, decodes common entities, and
 * preserves block boundaries. The result must still be reviewed against
 * official page fixtures before being treated as production ingestion.
 */
export const OFFICIAL_LAW_HTML_EXTRACTOR_VERSION = "tw-law-html-text-extractor.v1";

const DEFAULT_MAX_HTML_CHARS = 2 * 1024 * 1024;
const BLOCK_TAGS = new Set([
  "address", "article", "aside", "blockquote", "br", "dd", "div", "dl", "dt",
  "fieldset", "figcaption", "figure", "footer", "form", "h1", "h2", "h3",
  "h4", "h5", "h6", "header", "hr", "li", "main", "nav", "ol", "p",
  "section", "table", "tbody", "td", "tfoot", "th", "thead", "tr", "ul",
]);
const DROP_CONTENT_TAGS = new Set([
  "script", "style", "noscript", "svg", "canvas", "template", "iframe",
  "object", "embed", "head",
]);

const NAMED_ENTITIES = Object.freeze({
  amp: "&", apos: "'", bull: "•", copy: "©", gt: ">", hellip: "…",
  laquo: "«", ldquo: "“", lsquo: "‘", mdash: "—", nbsp: " ",
  ndash: "–", quot: '"', raquo: "»", rdquo: "”", reg: "®",
  rsquo: "’", trade: "™", lt: "<",
});

function decodeEntities(value) {
  return value.replace(/&(#(?:x[0-9a-f]+|[0-9]+)|[a-z][a-z0-9]+);?/gi, (whole, entity) => {
    if (entity[0] !== "#") return NAMED_ENTITIES[entity.toLowerCase()] ?? whole;
    const hex = entity[1]?.toLowerCase() === "x";
    const digits = entity.slice(hex ? 2 : 1);
    const point = Number.parseInt(digits, hex ? 16 : 10);
    if (!Number.isInteger(point) || point <= 0 || point > 0x10ffff ||
        (point >= 0xd800 && point <= 0xdfff)) return "\uFFFD";
    return String.fromCodePoint(point);
  });
}

function tagAttributes(tagSource) {
  const attrs = {};
  const attrPattern = /([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g;
  let match;
  while ((match = attrPattern.exec(tagSource))) {
    const name = match[1].toLowerCase();
    if (name === "style" || name === "aria-hidden" || name === "hidden") {
      attrs[name] = match[2] ?? match[3] ?? match[4] ?? "";
    }
  }
  return attrs;
}

function isHiddenTag(tagSource) {
  const attrs = tagAttributes(tagSource);
  const style = String(attrs.style || "").replace(/\s+/g, "").toLowerCase();
  return Object.hasOwn(attrs, "hidden") ||
    String(attrs["aria-hidden"]).toLowerCase() === "true" ||
    /(?:^|;)display:none(?:;|$)/.test(style) ||
    /(?:^|;)visibility:hidden(?:;|$)/.test(style);
}

export function extractOfficialLawPageText(html, {
  maxChars = DEFAULT_MAX_HTML_CHARS,
} = {}) {
  if (typeof html !== "string" || !html.trim()) {
    return { ok: false, error: "EMPTY_HTML" };
  }
  if (!Number.isInteger(maxChars) || maxChars < 1024 || maxChars > DEFAULT_MAX_HTML_CHARS) {
    return { ok: false, error: "INVALID_SIZE_LIMIT" };
  }
  if (html.length > maxChars) return { ok: false, error: "HTML_TOO_LARGE" };

  const output = [];
  const dropStack = [];
  const hiddenStack = [];
  const tokenPattern = /<!--[\s\S]*?-->|<![^>]*>|<\/?[a-z][^>]*>|[^<]+|</gi;
  let match;
  while ((match = tokenPattern.exec(html))) {
    const token = match[0];
    if (token.startsWith("<!--") || /^<!/i.test(token)) continue;

    const tagMatch = token.match(/^<\s*(\/?)\s*([a-z][a-z0-9:-]*)\b([^>]*)>$/i);
    if (!tagMatch) {
      if (!dropStack.length && !hiddenStack.length) output.push(decodeEntities(token));
      continue;
    }

    const closing = Boolean(tagMatch[1]);
    const tag = tagMatch[2].toLowerCase();
    const tail = tagMatch[3] || "";
    const selfClosing = /\/\s*$/.test(tail) || ["area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "param", "source", "track", "wbr"].includes(tag);

    if (closing) {
      if (DROP_CONTENT_TAGS.has(tag)) {
        const index = dropStack.lastIndexOf(tag);
        if (index >= 0) dropStack.splice(index);
      }
      if (hiddenStack.length && hiddenStack[hiddenStack.length - 1] === tag) hiddenStack.pop();
      if (!dropStack.length && !hiddenStack.length && BLOCK_TAGS.has(tag)) output.push("\n");
      continue;
    }

    if (DROP_CONTENT_TAGS.has(tag)) {
      if (!selfClosing) dropStack.push(tag);
      continue;
    }
    if (dropStack.length) continue;

    if (isHiddenTag(tail)) {
      if (!selfClosing) hiddenStack.push(tag);
      continue;
    }
    if (hiddenStack.length) continue;
    if (BLOCK_TAGS.has(tag)) output.push("\n");
  }

  const text = output.join("")
    .replace(/\r/g, "")
    .split("\n")
    .map(line => line.replace(/[\t\f\v ]+/g, " ").trim())
    .filter(Boolean)
    .join("\n")
    .trim();

  if (!text) return { ok: false, error: "NO_VISIBLE_TEXT" };
  return {
    ok: true,
    extractorVersion: OFFICIAL_LAW_HTML_EXTRACTOR_VERSION,
    text,
    characterCount: text.length,
    source: "HTML_VISIBLE_TEXT_APPROXIMATION",
    limitations: [
      "未使用瀏覽器 DOM；CSS 外部樣式造成的隱藏狀態無法辨識。",
      "尚未依官方頁面真實 HTML fixture 驗證欄位及條文完整性。",
      "不可將抽取文字直接視為完整、最新或具法律效力的法規資料。",
    ],
  };
}
