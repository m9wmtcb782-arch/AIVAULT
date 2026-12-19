/**
 * 11 法律文件生成及引用驗證引擎。
 * 硬性規則：必須執行 citation_consistency_check，交叉檢查法條、案號、網址、法規版本與案件事實；
 * 未驗證項目標記 NOT VERIFIED / REQUIRES REVIEW；保留 requires_human_review: true 與非持牌律師聲明。
 */
import { defineEngine, debate } from "./_define.mjs";
import { list, txt } from "../core/engine-kit.mjs";
import { enforceDocumentCompliance, mergeAdverseFacts } from "../core/guardrails.mjs";

const SHA = /^[a-f0-9]{64}$/i;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

function httpsUrl(u) {
  try { return new URL(u).protocol === "https:"; } catch { return false; }
}

/** 交叉檢查引用：法條、案號、網址、法規版本、案件事實。 */
export function citationConsistencyCheck(citations, input) {
  const checks = [];
  const add = (source_id, dimension, status, detail) => checks.push({ source_id, dimension, status, detail });
  const real = list(citations).filter((c) => c && c.source_type !== "pending_data_integration");
  const kd = (input && input.key_dates) || {};
  const eventDate = txt(kd.event_date);
  if (!real.length) {
    add(null, "statute", "PENDING", "沒有任何引用可供檢查；待 Bot 02 串接真實法源。");
  }
  for (const c of real) {
    const id = c.source_id;
    const verified = c.verification_status === "VERIFIED_LOCAL_DATASET" && SHA.test(txt(c.sha256) || txt(c.content_sha256));
    if (["statute", "regulation"].includes(c.source_type)) {
      add(id, "statute", txt(c.citation) || txt(c.title) ? (verified ? "REQUIRES REVIEW" : "NOT VERIFIED") : "NOT VERIFIED",
        txt(c.citation) || txt(c.title) ? "有法規名稱或條號，內容是否正確須人工比對原文。" : "缺少法規名稱或條號。");
    }
    if (["precedent", "judgment"].includes(c.source_type)) {
      add(id, "case_number", txt(c.citation) ? (verified ? "REQUIRES REVIEW" : "NOT VERIFIED") : "NOT VERIFIED",
        txt(c.citation) ? "有案號，是否存在及內容須人工比對。" : "缺少案號。");
    }
    add(id, "url", httpsUrl(txt(c.source_url)) ? (verified ? "REQUIRES REVIEW" : "NOT VERIFIED") : "NOT VERIFIED",
      httpsUrl(txt(c.source_url)) ? "網址為 HTTPS，內容尚未經本引擎連線查證。" : "缺少有效 HTTPS 來源網址。");
    if (["statute", "regulation"].includes(c.source_type)) {
      const from = txt(c.effective_from);
      const to = txt(c.effective_to);
      let st = "PENDING";
      let detail = "未提供法規版本生效日期或案件事件日期，無法確認適用版本。";
      if (DATE.test(from) && DATE.test(eventDate)) {
        const inRange = from <= eventDate && (!DATE.test(to) || eventDate < to);
        st = inRange ? "REQUIRES REVIEW" : "REJECTED";
        detail = inRange ? "事件日期落在此版本生效期間內，仍須人工確認過渡規定。" : "事件日期不在此版本生效期間內，版本可能不適用。";
      }
      add(id, "statute_version", st, detail);
    }
    const hashOk = SHA.test(txt(c.sha256) || txt(c.content_sha256));
    if (c.content_sha256 && c.sha256 && c.content_sha256 !== c.sha256) add(id, "content_hash", "REJECTED", "sha256 與 content_sha256 不一致。");
    else add(id, "content_hash", hashOk ? "REQUIRES REVIEW" : "NOT VERIFIED", hashOk ? "附內容雜湊，尚未重新比對原文。" : "缺少有效內容雜湊。");
  }
  const facts = list(input && input.facts);
  add(null, "case_facts", facts.length ? "REQUIRES REVIEW" : "PENDING", facts.length ? "文書引用 " + facts.length + " 項案件事實，須與當事人確認。" : "未提供案件事實。");
  const summary = { CONFIRMED: 0, "NOT VERIFIED": 0, "REQUIRES REVIEW": 0, REJECTED: 0, PENDING: 0 };
  for (const c of checks) summary[c.status] = (summary[c.status] || 0) + 1;
  const overall = summary.REJECTED ? "REJECTED" : summary["NOT VERIFIED"] ? "NOT VERIFIED" : summary.PENDING ? "PENDING" : "REQUIRES REVIEW";
  return {
    performed: true,
    dimensions_checked: ["statute", "case_number", "url", "statute_version", "content_hash", "case_facts"],
    checks,
    summary,
    overall_status: overall,
    note: "本檢查只做結構與一致性比對，不會連線查證；任何項目都不會被自動標為 CONFIRMED。",
  };
}

const engine = await defineEngine({
  engineId: "11-legal-documents",
  name: "11 法律文件生成及引用驗證引擎",
  description: "產生法律文件草稿並執行引用一致性檢查；草稿必附來源引用或 REQUIRES_VERIFIED_CITATION 標記、requires_human_review: true 與非持牌律師聲明。",
  analyze(input, h) {
    const type = txt(input.requested_document_type) || "案件分析意見草稿";
    const facts = list(input.facts);
    const adverse = mergeAdverseFacts(h.extractedAdverse, list(debate(input).adverse_facts));
    const citations = h.legalSources.map((s) => ({ ...s }));
    const consistency = citationConsistencyCheck(citations, input);
    const draft = enforceDocumentCompliance({
      document_type: type,
      title: type + "（AI 輔助草稿，待人工覆核）",
      sections: [
        { heading: "一、案件概要", content: txt(input.case_summary) },
        { heading: "二、事實", content: facts.length ? facts.map((f, i) => (i + 1) + ". " + txt(f.statement)).join("\n") : "（未提供事實）" },
        { heading: "三、主張", content: list(input.claims).length ? list(input.claims).map((c, i) => (i + 1) + ". " + txt(c.statement)).join("\n") : "（未提供主張）" },
        { heading: "四、對當事人不利事項", content: adverse.map((a, i) => (i + 1) + ". " + a.description).join("\n") },
        { heading: "五、法律依據", content: citations.some((c) => c.verification_status === "VERIFIED_LOCAL_DATASET") ? "見來源引用（適用性待人工覆核）。" : "法律依據尚待查證（REQUIRES_VERIFIED_CITATION），本草稿不引用任何未經查證的法條或判決。" },
        { heading: "六、引用一致性檢查", content: "整體狀態：" + consistency.overall_status + "；檢查 " + consistency.checks.length + " 項。" },
      ],
      source_citations: citations,
      adverse_facts: adverse,
      citation_consistency_check: consistency,
    });
    h.trace.add("draft_document", "產生「" + type + "」草稿骨架。");
    h.trace.add("citation_consistency_check", "引用一致性檢查 " + consistency.checks.length + " 項，整體：" + consistency.overall_status + "。");
    h.trace.add("document_guardrail", "已強制 requires_human_review=true、非持牌律師聲明，引用 " + draft.source_citations.length + " 筆。");
    return {
      output: { document: draft, citation_consistency_check: consistency },
      status: consistency.overall_status === "REJECTED" ? "NOT VERIFIED" : undefined,
    };
  },
});
export const { engineId, name, description, inputSchema, outputSchema, run } = engine;
