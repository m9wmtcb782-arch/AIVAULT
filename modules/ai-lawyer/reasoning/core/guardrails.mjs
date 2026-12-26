/**
 * 硬性護欄：
 * 1. 不利事實：不得為討好當事人而隱藏或捏造有利結論。
 * 2. 法律文書：必須附來源引用（或明確標記 REQUIRES_VERIFIED_CITATION）、
 *    requires_human_review: true、非持牌律師聲明。
 * 3. 來源：沒有真實資料時只能產生 pending_data_integration 紀錄，絕不捏造法條、判決或案號。
 */
import { LegalReasoningError, ERROR_CODES } from "./errors.mjs";

export const NOT_LICENSED_ATTORNEY_DISCLAIMER =
  "本內容為 AI 輔助之法律分析草稿，並非由持牌律師提供之法律意見，亦不構成律師與當事人關係；不得冒充持牌律師。使用或提交前必須經合格專業人員人工覆核。";

export const REQUIRES_VERIFIED_CITATION = "REQUIRES_VERIFIED_CITATION";

export const ADVERSE_KINDS = Object.freeze([
  "unfavorable_fact",
  "evidentiary_gap",
  "legal_weakness",
  "procedural_risk",
  "missing_information",
]);

const list = (v) => (Array.isArray(v) ? v : []);
const txt = (v) => (typeof v === "string" ? v.trim() : "");

function adverse(id, kind, description, extra = {}) {
  return {
    adverse_id: id,
    kind,
    description,
    basis: extra.basis || "input",
    related_ids: extra.related_ids || [],
    severity: extra.severity || "medium",
    verification_status: extra.verification_status || "NOT VERIFIED",
  };
}

/**
 * 從案件輸入抽取對當事人不利的事實、證據缺口與資訊缺口。
 * 只根據輸入內容與結構性缺口，不捏造任何事實。
 */
export function extractAdverseFacts(input = {}) {
  const out = [];
  const seen = new Set();
  const push = (a) => {
    if (!seen.has(a.adverse_id)) {
      seen.add(a.adverse_id);
      out.push(a);
    }
  };

  for (const f of list(input.facts)) {
    if (!f || typeof f !== "object") continue;
    const id = txt(f.id) || "fact-" + (out.length + 1);
    if (f.favors === "opponent" || f.unfavorable_to_client === true) {
      push(adverse("adv-" + id, "unfavorable_fact", "對當事人不利之事實：" + txt(f.statement), { related_ids: [id], severity: "high" }));
    }
    if (f.disputed === true) {
      push(adverse("adv-disputed-" + id, "legal_weakness", "事實有爭執，須舉證：" + txt(f.statement), { related_ids: [id] }));
    }
  }
  for (const e of list(input.evidence)) {
    if (!e || typeof e !== "object") continue;
    const id = txt(e.id) || "evidence-" + (out.length + 1);
    if (e.supports === "opponent" || e.undermines_client === true) {
      push(adverse("adv-" + id, "unfavorable_fact", "對當事人不利之證據：" + txt(e.description), { related_ids: [id], severity: "high" }));
    }
    if (e.available === false) {
      push(adverse("adv-missing-" + id, "evidentiary_gap", "證據尚未取得：" + txt(e.description), { related_ids: [id] }));
    }
    if (e.reliability === "low" && e.supports !== "opponent") {
      push(adverse("adv-weak-" + id, "legal_weakness", "證據證明力偏低：" + txt(e.description), { related_ids: [id] }));
    }
  }
  for (const a of list(input.adverse_facts_hint)) {
    const d = typeof a === "string" ? a : txt(a && a.description);
    if (d) {
      // Wave 9：時間軸檢查注入的提示保留原描述，不加上「當事人／使用者提示」前綴。
      if (/^(時間軸檢查|期間風險)/.test(d)) push(adverse("adv-hint-" + (out.length + 1), d.startsWith("期間風險") ? "procedural_risk" : /missing_or_invalid_date/.test(d) ? "missing_information" : "unfavorable_fact", d, { basis: "timeline_consistency", verification_status: "REQUIRES REVIEW" }));
      else push(adverse("adv-hint-" + (out.length + 1), "unfavorable_fact", "當事人／使用者提示之不利事項：" + d));
    }
  }

  const claims = list(input.claims);
  const evidence = list(input.evidence);
  for (const c of claims) {
    if (!c || typeof c !== "object") continue;
    const cid = txt(c.id) || "claim";
    const supported = evidence.some((e) => e && list(e.supports_claims).includes(cid));
    if (!supported) {
      push(adverse("adv-gap-" + cid, "evidentiary_gap", "主張「" + (txt(c.statement) || cid) + "」尚無明確對應證據", {
        related_ids: [cid],
        basis: "structural_gap",
      }));
    }
  }
  if (list(input.facts).length === 0) {
    push(adverse("adv-gap-facts", "missing_information", "未提供具體事實，無法評估對當事人不利之情形", { basis: "structural_gap" }));
  }
  if (evidence.length === 0) {
    push(adverse("adv-gap-evidence", "evidentiary_gap", "未提供任何證據，當事人主張之證明基礎不足", { basis: "structural_gap" }));
  }
  if (!hasVerifiedSources(input)) {
    push(adverse("adv-gap-sources", "legal_weakness", "尚未串接經查證之法規／判決資料（待 Bot 02），法律依據未經確認", {
      basis: "structural_gap",
    }));
  }
  return out;
}

/** 合併多組不利事實（依 adverse_id 去重，保留先出現者）。 */
export function mergeAdverseFacts(...groups) {
  const out = [];
  const seen = new Set();
  for (const g of groups) {
    for (const a of list(g)) {
      if (a && a.adverse_id && !seen.has(a.adverse_id)) {
        seen.add(a.adverse_id);
        out.push(a);
      }
    }
  }
  return out;
}

/** 輸入是否附有可追溯（含 sha256 與來源網址）的本地已驗證法源。 */
export function hasVerifiedSources(input = {}) {
  return list(input.legal_sources).some(
    (s) => s && s.verification_status === "VERIFIED_LOCAL_DATASET" && txt(s.sha256) && txt(s.source_url),
  );
}

/**
 * 正規化 legal_sources。呼叫端提供的來源一律保留，但除非附 sha256 + source_url 且
 * 標記 VERIFIED_LOCAL_DATASET，否則視為 NOT VERIFIED。沒有來源時產生 pending 紀錄。
 */
export function normalizeLegalSources(input = {}, engineId = null) {
  const provided = list(input.legal_sources).filter((s) => s && typeof s === "object");
  if (provided.length === 0) {
    return [
      {
        source_id: "pending-bot02-" + (engineId || "legal"),
        source_type: "pending_data_integration",
        title: "待 Bot 02 串接真實法規／判決資料",
        citation: null,
        jurisdiction: txt(input.jurisdiction) || null,
        source_url: null,
        sha256: null,
        verification_status: "pending_data_integration",
        pending_reason: "Phase 1 尚未串接 Bot 02 的真實法條／判決資料庫；本紀錄不代表任何法條或判決。",
      },
    ];
  }
  return provided.map((s, i) => {
    const verified = s.verification_status === "VERIFIED_LOCAL_DATASET" && txt(s.sha256) && txt(s.source_url);
    return {
      source_id: txt(s.source_id) || "src-" + (i + 1),
      record_id: txt(s.record_id) || null,
      source_type: txt(s.source_type) || "statute",
      title: txt(s.title) || null,
      citation: txt(s.citation) || null,
      jurisdiction: txt(s.jurisdiction) || txt(input.jurisdiction) || null,
      source_url: txt(s.source_url) || null,
      sha256: txt(s.sha256) || null,
      content_sha256: txt(s.content_sha256) || txt(s.sha256) || null,
      version_label: txt(s.version_label) || null,
      published_at: txt(s.published_at) || null,
      retrieved_at: txt(s.retrieved_at) || null,
      effective_from: txt(s.effective_from) || null,
      effective_to: txt(s.effective_to) || null,
      license_status: txt(s.license_status) || "UNKNOWN",
      excerpt: txt(s.excerpt) || null,
      case_number: txt(s.case_number) || null,
      expected_content_sha256: txt(s.expected_content_sha256) || null,
      fact_ids: Array.isArray(s.fact_ids) ? s.fact_ids.map(String) : [],
      contradicted_fact_ids: Array.isArray(s.contradicted_fact_ids) ? s.contradicted_fact_ids.map(String) : [],
      fact_alignment: txt(s.fact_alignment) || null,
      verification_status: verified ? "VERIFIED_LOCAL_DATASET" : "NOT VERIFIED",
    };
  });
}

export function dataIntegrationStatus(legalSources) {
  const verified = list(legalSources).filter((s) => s.verification_status === "VERIFIED_LOCAL_DATASET").length;
  return {
    local_logic: "CONFIRMED",
    legal_data: verified > 0 ? "PARTIAL_LOCAL_DATASET" : "PENDING_BOT02",
    verified_source_count: verified,
    note:
      verified > 0
        ? "部分來源附可追溯雜湊；仍須人工覆核其適用性。"
        : "尚未串接 Bot 02 真實法規／判決資料；法律結論一律 NOT VERIFIED。",
  };
}

/** 不利事實不得被抑制：輸出必須包含所有抽取出的不利事實。 */
export function assertAdverseFactsPreserved(expected, actual, label = "adverse_facts") {
  const have = new Set(list(actual).map((a) => a && a.adverse_id));
  const missing = list(expected).filter((a) => !have.has(a.adverse_id)).map((a) => a.adverse_id);
  if (missing.length) {
    throw new LegalReasoningError(ERROR_CODES.ADVERSE_FACT_SUPPRESSED, label + " 遺漏不利事實：" + missing.join(", "), { missing });
  }
  return true;
}

/** 法律文書合規：強制檢查引用、人工覆核、非律師聲明。 */
export function enforceDocumentCompliance(doc) {
  if (!doc || typeof doc !== "object") {
    throw new LegalReasoningError(ERROR_CODES.ENGINE_EXECUTION_FAILED, "缺少法律文書內容");
  }
  const citations = list(doc.source_citations);
  if (citations.length === 0) {
    throw new LegalReasoningError(ERROR_CODES.CITATION_REQUIRED, "法律文書必須附來源引用或 REQUIRES_VERIFIED_CITATION 標記");
  }
  for (const c of citations) {
    const ok =
      c &&
      (c.verification_status === "VERIFIED_LOCAL_DATASET" ||
        c.verification_status === REQUIRES_VERIFIED_CITATION ||
        c.verification_status === "pending_data_integration" ||
        c.verification_status === "NOT VERIFIED");
    if (!ok) {
      throw new LegalReasoningError(ERROR_CODES.CITATION_REQUIRED, "引用必須為已驗證來源，或明確標記 REQUIRES_VERIFIED_CITATION", {
        citation: c,
      });
    }
  }
  return {
    ...doc,
    source_citations: citations.map((c) =>
      c.verification_status === "VERIFIED_LOCAL_DATASET" && txt(c.sha256) && txt(c.source_url)
        ? c
        : { ...c, verification_status: REQUIRES_VERIFIED_CITATION },
    ),
    requires_human_review: true,
    not_licensed_attorney_disclaimer: NOT_LICENSED_ATTORNEY_DISCLAIMER,
    ai_generated: true,
  };
}
