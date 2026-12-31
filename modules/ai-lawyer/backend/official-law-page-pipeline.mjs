/**
 * Orchestrates the isolated official law page path:
 * fixed-host fetch -> conservative visible-text extraction -> metadata parser.
 * This function is opt-in and is not wired to general Dark Star chat.
 */
import { fetchOfficialLawPage } from "./official-law-page-fetcher.mjs";
import { extractOfficialLawPageText } from "./official-law-page-html-extractor.mjs";
import { parseOfficialLawPageText } from "./official-law-page-text-parser.mjs";

export const OFFICIAL_LAW_PAGE_PIPELINE_VERSION = "tw-law-page-pipeline.v1";

export async function fetchAndParseOfficialLawPage(pcode, options = {}) {
  const fetched = await fetchOfficialLawPage(pcode, options);
  if (!fetched.ok) {
    return {
      ok: false,
      stage: "FETCH",
      error: fetched.error,
      sourceId: fetched.sourceId,
      pcode,
    };
  }

  const extracted = extractOfficialLawPageText(fetched.html);
  if (!extracted.ok) {
    return {
      ok: false,
      stage: "EXTRACT",
      error: extracted.error,
      sourceId: fetched.sourceId,
      pcode,
      url: fetched.url,
      retrievedAt: fetched.retrievedAt,
    };
  }

  const parsed = parseOfficialLawPageText(extracted.text, {
    retrievedAt: fetched.retrievedAt,
  });

  return {
    ok: parsed.ok,
    stage: parsed.ok ? "COMPLETE_WITH_LIMITATIONS" : "PARSE",
    error: parsed.ok ? null : parsed.error,
    pipelineVersion: OFFICIAL_LAW_PAGE_PIPELINE_VERSION,
    sourceId: fetched.sourceId,
    pcode,
    url: fetched.url,
    retrievedAt: fetched.retrievedAt,
    responseBytes: fetched.byteLength,
    extractedCharacters: extracted.characterCount,
    parsed,
    limitations: [
      ...extracted.limitations,
      "未以官方原始 HTML fixture 驗證完整性；需人工抽樣核對。",
      "此流程只解析單一現行法規頁，不包含沿革、歷史版本、附件或函釋。",
      "擷取成功不代表來源最新，也不構成法律意見。",
    ],
  };
}
