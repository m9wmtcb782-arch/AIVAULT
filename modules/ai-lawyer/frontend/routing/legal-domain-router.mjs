/**
 * Dark Star legal-domain router.
 *
 * Deterministic, browser-safe classification metadata only:
 * - no network, storage, model calls, or legal conclusions;
 * - supports multi-domain questions;
 * - conservative threshold and explicit low-confidence result;
 * - intended only for the isolated AI legal workspace.
 *
 * This is not an AI classifier and must not be represented as model reasoning.
 */
export const LEGAL_ROUTER_VERSION = "dark-star-legal-router.v1";

const DOMAINS = Object.freeze([
  { id: "constitutional_administrative", label: "憲法／行政法", terms: ["憲法", "基本權", "比例原則", "法律保留", "行政處分", "行政罰", "行政程序", "行政訴訟", "訴願", "國賠", "公法", "公務員懲戒", "行政機關"] },
  { id: "civil", label: "民法", terms: ["民法", "契約", "債務不履行", "侵權行為", "損害賠償", "不當得利", "物權", "所有權", "租賃", "買賣", "繼承", "遺囑", "婚姻", "親權", "扶養", "消滅時效"] },
  { id: "civil_procedure", label: "民事訴訟法", terms: ["民事訴訟", "民事訴訟法", "假扣押", "假處分", "支付命令", "舉證責任", "既判力", "訴訟標的", "管轄法院", "強制調解"] },
  { id: "criminal", label: "刑法", terms: ["刑法", "犯罪", "構成要件", "故意", "過失", "正當防衛", "緊急避難", "未遂", "共犯", "詐欺", "背信", "侵占", "傷害罪", "妨害自由", "竊盜", "恐嚇"] },
  { id: "criminal_procedure", label: "刑事訴訟法", terms: ["刑事訴訟", "刑事訴訟法", "偵查", "搜索票", "羈押", "交保", "起訴", "不起訴", "緩起訴", "證據能力", "傳聞法則", "自白", "上訴", "告訴", "告發"] },
  { id: "enforcement", label: "強制執行", terms: ["強制執行", "執行名義", "查封", "拍賣", "扣押薪資", "債權執行", "參與分配", "債務人異議", "執行法院"] },
  { id: "tax", label: "稅法／財政法", terms: ["稅法", "所得稅", "營業稅", "遺產稅", "贈與稅", "房地合一", "稅捐", "補稅", "逃漏稅", "核課期間", "租稅", "財政法", "稅務行政救濟"] },
  { id: "commercial_company", label: "商事／公司法", terms: ["公司法", "商業會計", "證券交易法", "董事", "股東會", "股權", "公司治理", "票據法", "票據", "商事", "企業併購", "內線交易"] },
  { id: "labor_social", label: "勞動／社會法", terms: ["勞基法", "勞動基準法", "勞動契約", "資遣", "解僱", "工資", "加班費", "職災", "勞保", "就業保險", "性別平等工作法", "勞資爭議", "退休金"] },
  { id: "intellectual_property", label: "智慧財產權", terms: ["著作權", "專利", "商標", "營業秘密", "智慧財產", "智財", "侵害著作權", "合理使用", "專利侵權"] },
  { id: "international_comparative", label: "國際／比較法", terms: ["國際法", "國際公法", "國際私法", "涉外", "比較法", "跨境", "管轄權", "準據法", "條約", "歐盟法", "美國法", "日本法"] },
  { id: "judgment_research", label: "判決／實務見解研究", terms: ["判決", "裁定", "最高法院", "最高行政法院", "憲法法庭", "大法庭", "裁判字號", "實務見解", "判例", "解釋字號"] },
  { id: "litigation_strategy", label: "訴訟策略／攻防", terms: ["訴訟策略", "答辯", "起訴狀", "準備書狀", "抗辯", "攻防", "法律意見書", "證據策略", "和解方案", "訴訟風險"] },
]);

function normalizeText(value) {
  return String(value || "").normalize("NFKC").toLowerCase().replace(/[\s\p{P}\p{S}]+/gu, "");
}

function scoreDomain(normalized, terms) {
  let score = 0;
  const matched = [];
  for (const term of terms) {
    const needle = normalizeText(term);
    if (needle && normalized.includes(needle)) {
      // Specific phrases contribute more than short generic terms.
      score += needle.length >= 4 ? 2 : 1;
      matched.push(term);
    }
  }
  return { score, matched };
}

/**
 * Classify a legal-workspace question. The returned domains are routing hints,
 * not legal conclusions. A backend must independently validate jurisdiction,
 * sources, permissions, and applicable law versions.
 */
export function classifyLegalQuestion(question, { jurisdiction = "TW", threshold = 2 } = {}) {
  const raw = String(question || "").trim();
  if (!raw) {
    return Object.freeze({
      version: LEGAL_ROUTER_VERSION, isLegal: false, domains: [], jurisdiction,
      confidence: "none", needsClarification: true, reason: "EMPTY_QUESTION",
    });
  }
  const normalized = normalizeText(raw);
  const ranked = DOMAINS.map((domain) => {
    const result = scoreDomain(normalized, domain.terms);
    return { id: domain.id, label: domain.label, score: result.score, matchedTerms: result.matched };
  }).filter((item) => item.score > 0).sort((a, b) => b.score - a.score || a.id.localeCompare(b.id));

  const selected = ranked.filter((item) => item.score >= threshold);
  if (!selected.length) {
    return Object.freeze({
      version: LEGAL_ROUTER_VERSION, isLegal: false, domains: [], jurisdiction,
      confidence: ranked.length ? "low" : "none", needsClarification: true,
      reason: ranked.length ? "BELOW_THRESHOLD" : "NO_LEGAL_SIGNAL",
    });
  }

  const top = selected[0].score;
  const confidence = top >= 4 ? "high" : "medium";
  const domains = selected.map(({ id, label, score, matchedTerms }) => Object.freeze({
    id, label, score, matchedTerms: Object.freeze(matchedTerms),
  }));
  return Object.freeze({
    version: LEGAL_ROUTER_VERSION, isLegal: true, domains: Object.freeze(domains),
    jurisdiction, confidence, needsClarification: false, reason: "KEYWORD_MATCH",
    notice: "此結果為規則式領域分類提示，不代表已完成 AI 法律推理或法源查證。",
  });
}

export function getLegalDomainLabels(result) {
  return Array.isArray(result && result.domains) ? result.domains.map((d) => d.label) : [];
}
