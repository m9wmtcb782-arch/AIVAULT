/**
 * 可注入的三層知識調度器（藍圖第 3 章）。
 *
 * - fixedKnowledgeProvider：查詢固定法律知識庫，以半開區間 [effective_from, effective_to) 篩選版本，並檢查 20 個標準欄位。
 * - liveResearchProvider：公開網路檢索。在呼叫任何 provider 之前，強制偵測並遮蔽／阻擋機密資料、個人資料與案號。
 * - caseMemoryProvider：以 PR #157 assertCaseMemoryScope 強制 case_id 隔離，拒絕跨案件紀錄。
 * - 未注入 provider 時：0 次外部呼叫，明確標記 PENDING / STRUCTURAL_OFFLINE。
 * - 外部呼叫需要「注入 provider」且「明確 allowExternalCall: true」；預設 allowExternalCall: false。
 * 本模組本身不發出任何網路請求。
 */
import { assertCaseMemoryScope, DATA_LAYERS } from "../../data-layer/core/legal-data-contract.mjs";
import { KNOWLEDGE_LAYERS, STANDARD_FIELDS_20, checkStandardFields, filterEffectiveVersions, isIsoDate } from "./blueprint-contract.mjs";

const list = (v) => (Array.isArray(v) ? v : []);
const txt = (v) => (typeof v === "string" ? v.trim() : "");

export const MASK = Object.freeze({
  national_id: "[遮蔽:身分證字號]",
  phone: "[遮蔽:電話]",
  email: "[遮蔽:電子郵件]",
  address: "[遮蔽:地址]",
  bank_account: "[遮蔽:帳號]",
  party_name: "[遮蔽:當事人姓名]",
  case_number: "[遮蔽:案號]",
});

const DETECTORS = [
  { type: "email", re: /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g },
  { type: "national_id", re: /\b[A-Za-z][12]\d{8}\b/g },
  { type: "case_number", re: /\d{2,3}\s*年度?\s*[\u4e00-\u9fff]{1,6}\s*字\s*第\s*\d+\s*號/g },
  { type: "case_number", re: /\d{2,3}\s*年\s*[\u4e00-\u9fff]{1,4}\s*字\s*第?\s*\d+\s*號/g },
  { type: "phone", re: /\b09\d{2}[-\s]?\d{3}[-\s]?\d{3}\b/g },
  {
    type: "address",
    re: /(?:[\u4e00-\u9fff]{1,4}[縣市])?[\u4e00-\u9fff]{1,4}[鄉鎮市區][\u4e00-\u9fff\d]{0,10}(?:路|街|道)(?:[\d一二三四五六七八九十]+段)?(?:\d+巷)?(?:\d+弄)?(?:\d+(?:之\d+)?)號(?:\d+樓)?/g,
  },
  { type: "bank_account", re: /(?:帳號|帳戶|銀行帳號|匯款帳號)\s*[:：]?\s*[\d\-\s]{6,24}\d/g },
  { type: "bank_account", re: /\b\d{3}-\d{3,6}-\d{3,8}(?:-\d{1,6})?\b/g },
  { type: "bank_account", re: /\b\d{10,16}\b/g },
  { type: "phone", re: /(?:\+?886[-\s]?)?\(?0\d{1,2}\)?[-\s]?\d{3,4}[-\s]?\d{3,4}(?:#\d+)?/g },
];

function escapeRe(s) {
  return s.replace(/[.*+?^\${}()|[\]\\]/g, "\\$&");
}

/** 從案件情境取得當事人真實姓名（僅用於遮蔽，不會輸出）。 */
export function partyNamesFromContext(caseContext = {}) {
  const names = [];
  for (const k of ["party_names", "client_names", "confidential_terms"]) names.push(...list(caseContext && caseContext[k]));
  for (const p of list(caseContext && caseContext.parties)) {
    if (typeof p === "string") names.push(p);
    else if (p && typeof p.name === "string") names.push(p.name);
  }
  return [...new Set(names.map(txt).filter((n) => n.length >= 2))];
}

/** 偵測查詢中的敏感資料類型（不回傳原始敏感值）。 */
export function detectSensitive(query, caseContext = {}) {
  const text = typeof query === "string" ? query : "";
  const found = [];
  for (const name of partyNamesFromContext(caseContext)) {
    if (text.includes(name)) found.push({ type: "party_name" });
  }
  for (const d of DETECTORS) {
    d.re.lastIndex = 0;
    if (d.re.test(text)) found.push({ type: d.type });
  }
  const counts = {};
  for (const f of found) counts[f.type] = (counts[f.type] || 0) + 1;
  return { detected: found.length > 0, types: Object.keys(counts), counts };
}

/**
 * 遮蔽公開檢索查詢中的敏感資料。
 * @returns {{ sanitized: string, detected: boolean, detected_types: string[], counts: object }}
 */
export function sanitizePublicQuery(query, caseContext = {}) {
  let text = typeof query === "string" ? query : "";
  const det = detectSensitive(text, caseContext);
  for (const name of partyNamesFromContext(caseContext).sort((a, b) => b.length - a.length)) {
    text = text.split(name).join(MASK.party_name);
  }
  for (const d of DETECTORS) {
    d.re.lastIndex = 0;
    text = text.replace(d.re, MASK[d.type]);
  }
  return { sanitized: text, detected: det.detected, detected_types: det.types, counts: det.counts };
}

export class KnowledgeDispatcher {
  /**
   * @param {object} [providers]
   * @param {{ queryFixed?: Function }} [providers.fixedKnowledgeProvider]
   * @param {{ search?: Function }} [providers.liveResearchProvider]
   * @param {{ loadCaseMemory?: Function }} [providers.caseMemoryProvider]
   * @param {object} [options]
   * @param {boolean} [options.allowExternalCall=false]
   * @param {"mask"|"block"} [options.liveQueryPolicy="block"] 偵測到敏感資料時：mask 送出遮蔽後查詢；block 完全不呼叫 provider
   */
  constructor(providers = {}, options = {}) {
    this.fixed = providers.fixedKnowledgeProvider || null;
    this.live = providers.liveResearchProvider || null;
    this.memory = providers.caseMemoryProvider || null;
    this.allowExternalCall = options.allowExternalCall === true;
    this.liveQueryPolicy = options.liveQueryPolicy === "mask" ? "mask" : "block";
    this.providerCalls = { fixed_knowledge_base: 0, live_web_search: 0, case_memory: 0 };
  }

  base(key) {
    return {
      layer_key: key,
      data_layer: KNOWLEDGE_LAYERS[key],
      records: [],
      provider_called: false,
      execution_status: "STRUCTURAL_OFFLINE",
    };
  }

  async dispatchFixedKnowledge(query = {}) {
    const out = this.base("fixed_knowledge_base");
    const target = txt(query.target_date) || txt(query.as_of_date) || null;
    if (!this.fixed || typeof this.fixed.queryFixed !== "function") {
      return { ...out, status: "PENDING", reason: "NO_FIXED_KNOWLEDGE_PROVIDER" };
    }
    if (!this.allowExternalCall) {
      return { ...out, status: "PENDING", reason: "EXTERNAL_CALL_NOT_ALLOWED" };
    }
    this.providerCalls.fixed_knowledge_base += 1;
    let raw;
    try {
      raw = await this.fixed.queryFixed({ ...query, external_call_authorized: true });
    } catch (err) {
      return { ...out, provider_called: true, status: "NOT VERIFIED", reason: "PROVIDER_FAILED" };
    }
    const records = list(raw && raw.records !== undefined ? raw.records : raw).filter((r) => r && typeof r === "object");
    const conformance = records.map((r) => ({ record_id: r.record_id ?? null, ...checkStandardFields(r) }));
    let selected = records;
    let version = null;
    if (target) {
      if (!isIsoDate(target)) return { ...out, provider_called: true, status: "NOT VERIFIED", reason: "INVALID_TARGET_DATE" };
      version = filterEffectiveVersions(records.filter((r) => !r.layer || r.layer === DATA_LAYERS.FIXED_LEGAL_KNOWLEDGE), target);
      selected = version.matches;
    }
    const nonConformant = conformance.filter((c) => !c.conformant).length;
    return {
      ...out,
      provider_called: true,
      records: selected,
      record_count_before_filter: records.length,
      target_date: target,
      interval: "[effective_from, effective_to)",
      ambiguous_versions: version ? version.ambiguous : false,
      standard_fields: [...STANDARD_FIELDS_20],
      field_conformance: conformance,
      status: selected.length === 0 ? "NOT VERIFIED" : "REQUIRES REVIEW",
      reason: nonConformant ? "STANDARD_FIELDS_NONCONFORMANT" : version && version.ambiguous ? "AMBIGUOUS_EFFECTIVE_VERSION" : null,
    };
  }

  async dispatchLiveResearch(query, caseContext = {}) {
    const out = this.base("live_web_search");
    const s = sanitizePublicQuery(query, caseContext);
    const privacy = {
      detected: s.detected,
      detected_types: s.detected_types,
      policy: this.liveQueryPolicy,
      action: s.detected ? (this.liveQueryPolicy === "block" ? "BLOCKED" : "MASKED") : "NONE",
    };
    if (s.detected && this.liveQueryPolicy === "block") {
      return { ...out, status: "REJECTED", reason: "SENSITIVE_DATA_IN_PUBLIC_QUERY", privacy, sanitized_query: s.sanitized };
    }
    if (!this.live || typeof this.live.search !== "function") {
      return { ...out, status: "PENDING", reason: "NO_LIVE_RESEARCH_PROVIDER", privacy, sanitized_query: s.sanitized };
    }
    if (!this.allowExternalCall) {
      return { ...out, status: "PENDING", reason: "EXTERNAL_CALL_NOT_ALLOWED", privacy, sanitized_query: s.sanitized };
    }
    const recheck = detectSensitive(s.sanitized, caseContext);
    if (recheck.detected) {
      return { ...out, status: "REJECTED", reason: "SENSITIVE_DATA_REMAINED_AFTER_MASKING", privacy: { ...privacy, action: "BLOCKED" }, sanitized_query: s.sanitized };
    }
    this.providerCalls.live_web_search += 1;
    try {
      const raw = await this.live.search({ query: s.sanitized, external_call_authorized: true });
      const records = list(raw && raw.results !== undefined ? raw.results : raw);
      return { ...out, provider_called: true, records, privacy, sanitized_query: s.sanitized, status: "NOT VERIFIED", note: "即時搜尋結果為時間點快照，不能取代固定知識庫。" };
    } catch (err) {
      return { ...out, provider_called: true, status: "NOT VERIFIED", reason: "PROVIDER_FAILED", privacy, sanitized_query: s.sanitized };
    }
  }

  async dispatchCaseMemory(caseId, query = {}) {
    const out = this.base("case_memory");
    const cid = txt(caseId);
    if (!cid) return { ...out, status: "REJECTED", reason: "CASE_ID_REQUIRED", case_id: null };
    if (!this.memory || typeof this.memory.loadCaseMemory !== "function") {
      return { ...out, status: "PENDING", reason: "NO_CASE_MEMORY_PROVIDER", case_id: cid };
    }
    if (!this.allowExternalCall) {
      return { ...out, status: "PENDING", reason: "EXTERNAL_CALL_NOT_ALLOWED", case_id: cid };
    }
    this.providerCalls.case_memory += 1;
    let raw;
    try {
      raw = await this.memory.loadCaseMemory({ case_id: cid, ...query });
    } catch (err) {
      return { ...out, provider_called: true, status: "NOT VERIFIED", reason: "PROVIDER_FAILED", case_id: cid };
    }
    const rows = list(raw && raw.records !== undefined ? raw.records : raw);
    try {
      const scoped = assertCaseMemoryScope(rows, cid);
      return { ...out, provider_called: true, records: scoped, case_id: cid, status: scoped.length ? "REQUIRES REVIEW" : "PENDING", scope_check: "CONFIRMED" };
    } catch (err) {
      return {
        ...out,
        provider_called: true,
        records: [],
        case_id: cid,
        status: "REJECTED",
        scope_check: "REJECTED",
        reason: (err && err.code) || "CROSS_CASE_DATA_LEAK",
        rejected_count: (err && err.details && err.details.rejected_count) || null,
      };
    }
  }

  /** 三層一起調度，回傳完整調度結果。 */
  async dispatchAll(request = {}) {
    const caseContext = request.case_context || {};
    const fixed = await this.dispatchFixedKnowledge(request.fixed_query || { target_date: request.target_date });
    const live = request.live_query !== undefined && request.live_query !== null
      ? await this.dispatchLiveResearch(request.live_query, caseContext)
      : { ...this.base("live_web_search"), status: "PENDING", reason: "NO_LIVE_QUERY" };
    const memory = await this.dispatchCaseMemory(request.case_id || caseContext.case_id, request.memory_query || {});
    return {
      contract_version: "knowledge-dispatcher-v1",
      fixed_knowledge_base: fixed,
      live_web_search: live,
      case_memory: memory,
      provider_calls: { ...this.providerCalls },
      external_calls_allowed: this.allowExternalCall,
      network_calls_by_dispatcher: 0,
      paid_api_calls_performed: 0,
      execution_status: "STRUCTURAL_OFFLINE",
    };
  }
}

export function createKnowledgeDispatcher(providers = {}, options = {}) {
  return new KnowledgeDispatcher(providers, options);
}
