/**
 * Parses text extracted from an official Taiwan law page.
 * This is not an HTML scraper: callers supply visible text from the official page.
 */
import { parseTaiwanOfficialDate } from "./official-source-freshness.mjs";

export const OFFICIAL_LAW_PAGE_TEXT_PARSER_VERSION = "tw-law-page-text-parser.v1";

function cleanLine(value) {
  return String(value || "")
    .replace(/\u00a0/g, " ")
    .replace(/^\s*【\d+†/, "")
    .replace(/】\s*$/, "")
    .replace(/\s+/g, " ")
    .trim();
}

function cleanExtractedText(value) {
  return String(value || "")
    .replace(/\|/g, " ")
    .replace(/【\d+†/g, "")
    .replace(/】/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function captureLabel(lines, label) {
  const re = new RegExp("^" + label + "\\s*[：:]\\s*(.*)$");
  for (let i = 0; i < lines.length; i += 1) {
    const match = lines[i].match(re);
    if (!match) continue;
    const inline = cleanExtractedText(match[1]);
    if (inline) return inline;
    return cleanExtractedText(lines[i + 1] || "") || null;
  }
  return null;
}

function parseArticles(lines) {
  const articles = [];
  let current = null;
  for (const raw of lines) {
    const line = cleanLine(raw);
    const heading = line.match(/^第\s*(\d+(?:[-之]\d+)?)\s*條(?:\s+(.*))?$/);
    if (heading) {
      if (current) current.text = current.parts.join("\n").trim();
      current = { number: heading[1], parts: heading[2] ? [heading[2]] : [] };
      articles.push(current);
      continue;
    }
    if (!current) continue;
    if (/^(:::|訂閱電子報|瀏覽人次總計|本月瀏覽人次|目前使用人次|電子報訂閱)/.test(line)) break;
    if (/^本網站係提供|^若有任何法律上的疑義|^法規整編資料截止日/.test(line)) break;
    if (/^第\s*[一二三四五六七八九十百]+\s*章/.test(line)) continue;
    if (/^(所有條文|編章節|條號查詢|條文檢索|沿革|立法歷程)/.test(line)) continue;
    if (line) current.parts.push(line);
  }
  if (current) current.text = current.parts.join("\n").trim();
  return articles
    .filter(item => item.text)
    .map(({ number, text }) => ({ number, text }));
}

function parseEffectiveStatus(statusText) {
  if (!statusText) return "UNSPECIFIED_ON_PAGE";
  if (/尚未生效|未生效/.test(statusText)) return "PARTIALLY_OR_NOT_YET_EFFECTIVE";
  if (/已廢止|廢止/.test(statusText)) return "EXPLICITLY_REPEALED";
  if (/現行有效|現行法規/.test(statusText)) return "EXPLICITLY_CURRENT";
  return "UNRECOGNIZED_EXPLICIT_STATUS";
}

export function parseOfficialLawPageText(input, { retrievedAt = null } = {}) {
  if (typeof input !== "string" || !input.trim()) {
    return { ok: false, error: "EMPTY_PAGE_TEXT" };
  }

  const lines = input.split(/\r?\n/).map(line => line.trim());
  const titleLine = captureLabel(lines, "法規名稱");
  const amendmentRaw = captureLabel(lines, "修正日期");\n  const promulgationRaw = captureLabel(lines, "公布日期");
  const category = captureLabel(lines, "法規類別");
  const cutoffRaw = captureLabel(lines, "法規整編資料截止日");
  const effectiveStatusRaw = captureLabel(lines, "生效狀態") || captureLabel(lines, "有效狀態") || captureLabel(lines, "法規狀態");
  const title = titleLine ? titleLine.replace(/\s+EN\s*$/, "").trim() : null;
  const articles = parseArticles(lines);
  const metadataFound = Boolean(title || amendmentRaw || category || cutoffRaw);

  if (!metadataFound && articles.length === 0) {
    return { ok: false, error: "OFFICIAL_PAGE_FIELDS_NOT_RECOGNIZED" };
  }

  return {
    ok: true,
    parserVersion: OFFICIAL_LAW_PAGE_TEXT_PARSER_VERSION,
    sourceId: "taiwan_law_portal_page",
    title,
    amendmentDate: parseTaiwanOfficialDate(amendmentRaw),
    amendmentDateRaw: amendmentRaw,\n    promulgationDate: parseTaiwanOfficialDate(promulgationRaw),\n    promulgationDateRaw: promulgationRaw,
    category,
    compilationCutoffDate: parseTaiwanOfficialDate(cutoffRaw),
    compilationCutoffDateRaw: cutoffRaw,
    retrievedAt: parseTaiwanOfficialDate(retrievedAt),
    effectiveStatus: parseEffectiveStatus(effectiveStatusRaw),
    effectiveStatusRaw,
    articles,
    articleCount: articles.length,
    limitations: [
      "輸入必須是呼叫端從官方頁面取得的可見文字；本模組不連網、不擷取 HTML。",
      "本頁文字未明確提供生效狀態時，回傳 UNSPECIFIED_ON_PAGE，不推定現行有效。",
      "沿革頁籤若未提供其內容，不會產生歷史版本紀錄。",
      "解析結果尚未經官方批次資料交叉驗證，不可單獨作為法律效力判斷。",
    ],
  };
}
