/**
 * Wave 5：公開輿論／新聞風險純規則分析。
 *
 * - 零網路呼叫；只接受事先整理好的公開新聞／輿論摘要（public_items / sentiment_summary）。
 * - 第二層個資／案號阻擋：重用 knowledge-dispatcher 的偵測；發現原始個資、當事人姓名或案號時，
 *   嚴格模式下立即 REJECTED（pii_blocked: true）。可選擇回傳不含原始個資的遮蔽檢查摘要。
 * - 純規則評估四個風險面向，execution_status: RULE_ONLY、ai_reasoning_performed: false。
 * - 硬性護欄：public_opinion_is_not_court_fact: true；每一項與整體評估只能是 NOT VERIFIED 或 REQUIRES REVIEW，
 *   即使輸入預先設定 CONFIRMED 或包含提示注入，也不會升級。
 */
import { sanitizePublicQuery, detectSensitive } from "../core/knowledge-dispatcher.mjs";
import { NOT_LICENSED_ATTORNEY_DISCLAIMER } from "../core/guardrails.mjs";

const list = (v) => (Array.isArray(v) ? v : []);
const txt = (v) => (typeof v === "string" ? v.trim() : "");

export const SENTIMENT_RISK_DIMENSIONS = Object.freeze([
  "reputation_damage_risk",
  "privacy_confidentiality_risk",
  "settlement_leverage_impact",
  "judicial_perception_impact",
]);

const KEYWORDS = {
  reputation_damage_risk: ["詐騙", "詐欺", "不實", "欺騙", "黑心", "惡劣", "醜聞", "譴責", "公審", "名譽", "抹黑", "指控", "爆料", "scam", "fraud"],
  privacy_confidentiality_risk: ["個資", "隱私", "外洩", "洩漏", "公開個資", "肉搜", "地址", "電話", "病歷", "機密", "dox"],
  settlement_leverage_impact: ["和解", "求償", "賠償", "抵制", "拒買", "集體訴訟", "申訴", "檢舉", "連署", "輿論壓力"],
  judicial_perception_impact: ["法院", "判決", "起訴", "檢察官", "法官", "司法", "訴訟", "裁判", "審判"],
};

const LEVELS = ["low", "medium", "high"];

function levelFor(hits, itemCount) {
  if (hits >= 3 || (itemCount >= 3 && hits >= 2)) return "high";
  if (hits >= 1) return "medium";
  return "low";
}

function itemText(item) {
  if (typeof item === "string") return item;
  if (!item || typeof item !== "object") return "";
  return [item.title, item.summary, item.text, item.content, item.snippet].map(txt).filter(Boolean).join(" ");
}

function collectStrings(value, out = []) {
  if (typeof value === "string") out.push(value);
  else if (Array.isArray(value)) value.forEach((v) => collectStrings(v, out));
  else if (value && typeof value === "object") Object.values(value).forEach((v) => collectStrings(v, out));
  return out;
}

function base(extra = {}) {
  return {
    analysis_version: "public-sentiment-risk-v1",
    public_opinion_is_not_court_fact: true,
    requires_human_review: true,
    not_licensed_attorney_disclaimer: NOT_LICENSED_ATTORNEY_DISCLAIMER,
    execution_status: "RULE_ONLY",
    ai_reasoning_performed: false,
    network_calls_performed: 0,
    ...extra,
  };
}

/**
 * @param {object} input { public_items?: [], sentiment_summary?: string, case_context?: object }
 * @param {object} [options] { caseContext?: object, includeSanitizedSummary?: boolean }
 */
export function analyzePublicSentimentRisk(input = {}, options = {}) {
  const src = input && typeof input === "object" ? input : {};
  const caseContext = { ...(src.case_context && typeof src.case_context === "object" ? src.case_context : {}), ...(options.caseContext || {}) };
  const payload = { public_items: src.public_items, sentiment_summary: src.sentiment_summary, items: src.items };
  const strings = collectStrings(payload);

  // 第二層個資／案號檢查：在任何分析之前。
  const detectedTypes = new Set();
  let detectedCount = 0;
  for (const s of strings) {
    const d = detectSensitive(s, caseContext);
    if (d.detected) { detectedCount += 1; d.types.forEach((t) => detectedTypes.add(t)); }
  }
  if (detectedCount > 0) {
    const out = base({
      status: "REJECTED",
      pii_blocked: true,
      verification_status: "REJECTED",
      reason: "SENSITIVE_DATA_IN_PUBLIC_SENTIMENT_INPUT",
      privacy: { detected: true, detected_types: [...detectedTypes].sort(), affected_string_count: detectedCount, policy: "block" },
      items: [],
      risk_dimensions: null,
      overall_assessment: null,
    });
    if (options.includeSanitizedSummary === true) {
      const sanitizedItems = list(src.public_items ?? src.items).map((it) => sanitizePublicQuery(itemText(it), caseContext).sanitized);
      const sanitizedSummary = typeof src.sentiment_summary === "string" ? sanitizePublicQuery(src.sentiment_summary, caseContext).sanitized : null;
      const recheck = [...sanitizedItems, sanitizedSummary || ""].some((s) => detectSensitive(s, caseContext).detected);
      out.sanitized_inspection_summary = { public_items: sanitizedItems, sentiment_summary: sanitizedSummary, residual_sensitive_detected: recheck, note: "僅供檢查遮蔽效果，不進行風險分析。" };
    }
    return out;
  }

  const rawItems = list(src.public_items ?? src.items);
  const items = rawItems.map((it, i) => {
    const text = itemText(it);
    const lower = text.toLowerCase();
    const hits = {};
    for (const dim of SENTIMENT_RISK_DIMENSIONS) hits[dim] = KEYWORDS[dim].filter((k) => lower.includes(k.toLowerCase()));
    return {
      item_id: (it && typeof it === "object" && txt(it.id)) || "public-item-" + (i + 1),
      source_label: (it && typeof it === "object" && (txt(it.source) || txt(it.outlet))) || null,
      published_at: (it && typeof it === "object" && txt(it.published_at)) || null,
      excerpt: text.slice(0, 200),
      keyword_hits: hits,
      input_verification_status: it && typeof it === "object" && it.verification_status !== undefined ? String(it.verification_status) : null,
      verification_status: Object.values(hits).some((h) => h.length) ? "REQUIRES REVIEW" : "NOT VERIFIED",
      is_court_fact: false,
      note: "公開報導或輿論僅為背景參考，不是法院認定的事實。",
    };
  });
  const summaryText = txt(src.sentiment_summary);
  const corpus = [summaryText, ...rawItems.map(itemText)].join("\n").toLowerCase();

  const risk_dimensions = {};
  for (const dim of SENTIMENT_RISK_DIMENSIONS) {
    const hits = KEYWORDS[dim].filter((k) => corpus.includes(k.toLowerCase()));
    const level = items.length || summaryText ? levelFor(hits.length, items.length) : "low";
    risk_dimensions[dim] = {
      dimension: dim,
      level,
      level_rank: LEVELS.indexOf(level),
      matched_keyword_count: hits.length,
      basis: "依公開摘要中的關鍵詞規則評估，非事實認定。",
      verification_status: hits.length ? "REQUIRES REVIEW" : "NOT VERIFIED",
    };
  }
  const maxRank = Math.max(...SENTIMENT_RISK_DIMENSIONS.map((d) => risk_dimensions[d].level_rank));
  const hasContent = items.length > 0 || !!summaryText;
  return base({
    status: hasContent ? "ANALYZED_RULE_ONLY" : "NO_PUBLIC_ITEMS",
    pii_blocked: false,
    privacy: { detected: false, detected_types: [], policy: "block" },
    items,
    item_count: items.length,
    risk_dimensions,
    overall_assessment: {
      level: LEVELS[maxRank],
      verification_status: hasContent ? "REQUIRES REVIEW" : "NOT VERIFIED",
      statement: "此為公開輿論／新聞風險的規則提示，不代表法院對事實的認定，也不預測裁判結果。",
    },
    verification_status: hasContent ? "REQUIRES REVIEW" : "NOT VERIFIED",
  });
}
