/**
 * Privacy-first request contract for the isolated Dark Star legal retrieval gateway.
 *
 * This module deliberately accepts only a small, allowlisted legal vocabulary.
 * It does not accept case facts, party names, transcripts, documents, or arbitrary
 * natural-language search text. It performs no network or storage operations.
 */
export const LEGAL_RETRIEVAL_CONTRACT_VERSION = "dark-star-legal-retrieval.v1";

export const LEGAL_DOMAIN_IDS = Object.freeze([
  "constitutional_administrative", "civil", "civil_procedure", "criminal",
  "criminal_procedure", "enforcement", "tax", "commercial_company",
  "labor_social", "intellectual_property", "international_comparative",
  "judgment_research", "litigation_strategy",
]);

export const LEGAL_SOURCE_KINDS = Object.freeze(["statute", "judgment", "constitutional"]);

export const TAIWAN_LAW_NAMES = Object.freeze([
  "中華民國憲法", "憲法", "憲法訴訟法", "民法", "民事訴訟法", "刑法",
  "刑事訴訟法", "行政程序法", "行政訴訟法", "訴願法", "國家賠償法",
  "強制執行法", "所得稅法", "營業稅法", "遺產及贈與稅法", "稅捐稽徵法",
  "公司法", "證券交易法", "勞動基準法", "勞工退休金條例", "勞工保險條例",
  "著作權法", "專利法", "商標法", "個人資料保護法", "消費者保護法",
  "政府採購法", "公平交易法",
]);

// Exact-match vocabulary only. Free text and party names cannot be forwarded.
export const ALLOWED_LEGAL_SEARCH_TERMS = Object.freeze([
  "憲法", "基本權", "比例原則", "法律保留", "行政處分", "行政罰",
  "行政程序", "行政訴訟", "訴願", "國家賠償", "公法",
  "契約", "債務不履行", "侵權行為", "損害賠償", "不當得利", "物權",
  "租賃", "買賣", "繼承", "婚姻", "扶養", "消滅時效",
  "民事訴訟", "假扣押", "假處分", "支付命令", "舉證責任", "既判力",
  "刑法", "犯罪", "構成要件", "故意", "過失", "正當防衛", "未遂",
  "詐欺", "背信", "侵占", "傷害", "竊盜", "恐嚇",
  "刑事訴訟", "偵查", "搜索", "羈押", "起訴", "不起訴", "證據能力",
  "強制執行", "執行名義", "查封", "拍賣", "扣押薪資",
  "所得稅", "營業稅", "遺產稅", "贈與稅", "稅捐", "核課期間",
  "公司法", "證券交易法", "董事", "股東會", "公司治理",
  "勞動基準法", "勞動契約", "資遣", "解僱", "工資", "加班費", "職災",
  "著作權", "專利", "商標", "營業秘密", "合理使用",
  "國際法", "國際私法", "比較法", "準據法", "條約",
  "判決", "裁定", "最高法院", "最高行政法院", "憲法法庭", "大法庭",
]);

const ALLOWED_KEYS = new Set([
  "jurisdiction", "domain", "source_kind", "law_name", "article_number",
  "case_number", "search_terms",
]);

const PERSONAL_DATA_PATTERNS = [
  /\b[A-Z][12]\d{8}\b/i,                 // Taiwan national ID
  /\b09\d{2}[- ]?\d{3}[- ]?\d{3}\b/,    // Taiwan mobile
  /[\w.+-]+@[\w-]+\.[\w.-]+/,           // email
  /\b\d{10,16}\b/,                       // account / card-like number
];

const CASE_NUMBER_RE = /^\d{2,3}年度[\u4e00-\u9fff]{1,10}字第\d{1,6}號$/;

function fail(code, message) {
  return { valid: false, error: { code, message } };
}

function hasPersonalIdentifier(value) {
  return PERSONAL_DATA_PATTERNS.some((pattern) => pattern.test(String(value || "")));
}

/**
 * Validate the exact external-search payload. Unknown keys are rejected rather than ignored,
 * preventing accidental forwarding of confidential case data through future callers.
 */
export function validateLegalRetrievalRequest(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    return fail("INVALID_BODY", "Request body must be a JSON object.");
  }

  const unknown = Object.keys(input).filter((key) => !ALLOWED_KEYS.has(key));
  if (unknown.length) {
    return fail("UNEXPECTED_FIELDS", "Only structured legal search fields are accepted.");
  }

  for (const value of Object.values(input)) {
    if (typeof value === "string" && hasPersonalIdentifier(value)) {
      return fail("PERSONAL_DATA_BLOCKED", "Potential personal identifiers are not accepted by public legal search.");
    }
  }

  if (input.jurisdiction !== "TW") {
    return fail("UNSUPPORTED_JURISDICTION", "Only Taiwan jurisdiction is currently supported.");
  }
  if (!LEGAL_DOMAIN_IDS.includes(input.domain)) {
    return fail("INVALID_DOMAIN", "A supported legal domain is required.");
  }
  if (!LEGAL_SOURCE_KINDS.includes(input.source_kind)) {
    return fail("INVALID_SOURCE_KIND", "source_kind must be statute, judgment, or constitutional.");
  }

  if (input.law_name !== undefined && !TAIWAN_LAW_NAMES.includes(input.law_name)) {
    return fail("LAW_NAME_NOT_ALLOWLISTED", "Only recognized Taiwan law titles are accepted.");
  }
  if (input.article_number !== undefined &&
      (!Number.isInteger(input.article_number) || input.article_number < 1 || input.article_number > 9999)) {
    return fail("INVALID_ARTICLE_NUMBER", "article_number must be an integer from 1 to 9999.");
  }
  if (input.case_number !== undefined &&
      (typeof input.case_number !== "string" || !CASE_NUMBER_RE.test(input.case_number))) {
    return fail("INVALID_CASE_NUMBER", "case_number must use a structured Taiwan court docket format.");
  }

  if (input.search_terms !== undefined) {
    if (!Array.isArray(input.search_terms) || input.search_terms.length > 5) {
      return fail("INVALID_SEARCH_TERMS", "search_terms must be an array of at most five approved legal terms.");
    }
    if (input.search_terms.some((term) =>
      typeof term !== "string" || !ALLOWED_LEGAL_SEARCH_TERMS.includes(term)
    )) {
      return fail("SEARCH_TERM_NOT_ALLOWLISTED", "Free text, names, and case narratives are not accepted as search terms.");
    }
  }

  const hasCriterion = !!input.law_name || !!input.case_number ||
    (Array.isArray(input.search_terms) && input.search_terms.length > 0);
  if (!hasCriterion) {
    return fail("SEARCH_CRITERION_REQUIRED", "Provide an approved law name, docket number, or legal search term.");
  }
  if (input.source_kind === "statute" && !input.law_name && !input.search_terms?.length) {
    return fail("LAW_NAME_REQUIRED", "Statute searches require an allowlisted law name or legal term.");
  }
  if (input.source_kind === "judgment" && !input.case_number && !input.search_terms?.length) {
    return fail("JUDGMENT_CRITERION_REQUIRED", "Judgment searches require a docket number or approved legal term.");
  }

  return {
    valid: true,
    value: Object.freeze({
      contract_version: LEGAL_RETRIEVAL_CONTRACT_VERSION,
      jurisdiction: "TW",
      domain: input.domain,
      source_kind: input.source_kind,
      ...(input.law_name ? { law_name: input.law_name } : {}),
      ...(input.article_number !== undefined ? { article_number: input.article_number } : {}),
      ...(input.case_number ? { case_number: input.case_number } : {}),
      ...(input.search_terms?.length ? { search_terms: Object.freeze([...input.search_terms]) } : {}),
    }),
  };
}

export default { validateLegalRetrievalRequest };
