/**
 * 11 法律文件生成及引用驗證引擎。
 * 硬性規則：必須執行 citation_consistency_check，對每一筆引用逐項檢查 5 個面向：
 *   (a) 法條 citation、(b) 案號 case_number（適用時）、(c) 來源網址 source_url、
 *   (d) 版本 version_label／半開區間 [effective_from, effective_to)、(e) content_sha256 ＋ 事實一致性 fact_alignment。
 * 缺少或未驗證的欄位一律降為 NOT VERIFIED 或 REQUIRES REVIEW；雜湊、版本或事實矛盾時為 REJECTED。
 * 保留 requires_human_review: true 與非持牌律師聲明。
 * 支援 5 種臺灣法律實務文件模板（templates/tw-legal-documents.mjs）。
 */
import { defineEngine, debate } from "./_define.mjs";
import { list, txt } from "../core/engine-kit.mjs";
import { enforceDocumentCompliance, mergeAdverseFacts, REQUIRES_VERIFIED_CITATION } from "../core/guardrails.mjs";
import { isEffectiveOn, isIsoDate } from "../core/blueprint-contract.mjs";
import {
  TW_DOCUMENT_TEMPLATES,
  ATTORNEY_DEMAND_LETTER_NOTICE,
  resolveTemplateId,
  buildTemplateSections,
} from "../templates/tw-legal-documents.mjs";

const SHA = /^[a-f0-9]{64}$/i;

function httpsUrl(u) {
  try { return new URL(u).protocol === "https:"; } catch { return false; }
}

const SEVERITY = { CONFIRMED: 0, "REQUIRES REVIEW": 1, PENDING: 2, "NOT VERIFIED": 3, REJECTED: 4 };
function worst(statuses) {
  let w = "CONFIRMED";
  for (const s of statuses) if ((SEVERITY[s] ?? 3) > SEVERITY[w]) w = s;
  return w;
}

function isVerified(c) {
  return c.verification_status === "VERIFIED_LOCAL_DATASET" && SHA.test(txt(c.sha256) || txt(c.content_sha256)) && httpsUrl(txt(c.source_url));
}

/** 對單一引用逐項檢查 5 個面向。 */
export function checkCitationItem(c, input = {}) {
  const facts = list(input.facts);
  const eventDate = txt(input.key_dates && input.key_dates.event_date);
  const verified = isVerified(c);
  const isJudgment = ["precedent", "judgment"].includes(c.source_type);
  const isStatute = ["statute", "regulation"].includes(c.source_type);
  const dims = {};

  // (a) 法條 citation
  if (isJudgment) dims.citation = { status: "NOT_APPLICABLE", detail: "判決／判例來源，法條面向不適用。" };
  else if (!(txt(c.citation) || txt(c.title))) dims.citation = { status: "NOT VERIFIED", detail: "缺少法規名稱或條號。" };
  else dims.citation = { status: verified ? "REQUIRES REVIEW" : "NOT VERIFIED", detail: "有法規名稱或條號，內容是否正確須人工比對原文。" };

  // (b) 案號 case_number
  const caseNo = txt(c.case_number) || (isJudgment ? txt(c.citation) : "");
  if (!isJudgment) dims.case_number = { status: "NOT_APPLICABLE", detail: "非判決來源，案號面向不適用。" };
  else if (!caseNo) dims.case_number = { status: "NOT VERIFIED", detail: "缺少案號。" };
  else dims.case_number = { status: verified ? "REQUIRES REVIEW" : "NOT VERIFIED", detail: "有案號，是否存在及內容須人工比對。" };

  // (c) 來源網址
  dims.source_url = httpsUrl(txt(c.source_url))
    ? { status: verified ? "REQUIRES REVIEW" : "NOT VERIFIED", detail: "網址為 HTTPS，內容尚未經本引擎連線查證。" }
    : { status: "NOT VERIFIED", detail: "缺少有效 HTTPS 來源網址。" };

  // (d) 版本
  const from = c.effective_from;
  const to = c.effective_to;
  if (!txt(c.version_label) && !isIsoDate(from)) {
    dims.version = { status: isStatute ? "NOT VERIFIED" : "PENDING", detail: "缺少版本標籤與生效日期。" };
  } else if (!isIsoDate(eventDate)) {
    dims.version = { status: "PENDING", detail: "未提供案件事件日期，無法確認適用版本。" };
  } else if (!isIsoDate(from)) {
    dims.version = { status: "PENDING", detail: "有版本標籤但缺少生效起始日，無法以半開區間判斷。" };
  } else if (to !== null && to !== undefined && !isIsoDate(to)) {
    dims.version = { status: "NOT VERIFIED", detail: "生效結束日格式不正確。" };
  } else if (isEffectiveOn({ effective_from: from, effective_to: to ?? null }, eventDate)) {
    dims.version = { status: "REQUIRES REVIEW", detail: "事件日期落在 [effective_from, effective_to) 內，仍須人工確認過渡規定。" };
  } else {
    dims.version = { status: "REJECTED", detail: "事件日期不在 [effective_from, effective_to) 內，版本可能不適用。" };
  }

  // (e) content_sha256 ＋ 事實一致性
  const hash = txt(c.content_sha256) || txt(c.sha256);
  let hashStatus;
  let hashDetail;
  if (c.content_sha256 && c.sha256 && c.content_sha256 !== c.sha256) { hashStatus = "REJECTED"; hashDetail = "sha256 與 content_sha256 不一致。"; }
  else if (c.expected_content_sha256 && hash && c.expected_content_sha256 !== hash) { hashStatus = "REJECTED"; hashDetail = "內容雜湊與預期值不符。"; }
  else if (SHA.test(hash)) { hashStatus = "REQUIRES REVIEW"; hashDetail = "附內容雜湊，尚未重新比對原文。"; }
  else { hashStatus = "NOT VERIFIED"; hashDetail = "缺少有效內容雜湊。"; }

  const ids = new Set(facts.map((f, i) => txt(f && f.id) || "fact-" + (i + 1)));
  const aligned = list(c.fact_ids).map(String);
  const contradicted = list(c.contradicted_fact_ids).map(String);
  let factStatus;
  let factDetail;
  if (c.fact_alignment === "contradicted" || contradicted.length) { factStatus = "REJECTED"; factDetail = "引用與案件事實矛盾。"; }
  else if (aligned.some((id) => !ids.has(id))) { factStatus = "REJECTED"; factDetail = "引用指向不存在的案件事實：" + aligned.filter((id) => !ids.has(id)).join("、"); }
  else if (!facts.length) { factStatus = "PENDING"; factDetail = "未提供案件事實，無法比對。"; }
  else if (c.fact_alignment === "aligned" || aligned.length) { factStatus = "REQUIRES REVIEW"; factDetail = "已對應案件事實，仍須人工確認。"; }
  else { factStatus = "NOT VERIFIED"; factDetail = "未標示引用與案件事實的對應關係。"; }

  const applicable = Object.values(dims).map((d) => d.status).filter((s) => s !== "NOT_APPLICABLE");
  const itemStatus = worst([...applicable, hashStatus, factStatus]);
  return {
    source_id: c.source_id,
    source_type: c.source_type,
    dimensions: {
      ...dims,
      content_sha256: { status: hashStatus, detail: hashDetail },
      fact_alignment: { status: factStatus, detail: factDetail },
    },
    item_verification_status: itemStatus === "CONFIRMED" ? "REQUIRES REVIEW" : itemStatus,
  };
}

/** 交叉檢查引用：逐筆、五面向。 */
export function citationConsistencyCheck(citations, input) {
  const all = list(citations).filter((c) => c && typeof c === "object");
  const real = all.filter((c) => c.source_type !== "pending_data_integration");
  const items = real.map((c) => checkCitationItem(c, input || {}));
  const checks = [];
  for (const it of items) {
    for (const [dimension, d] of Object.entries(it.dimensions)) checks.push({ source_id: it.source_id, dimension, status: d.status, detail: d.detail });
  }
  if (!real.length) checks.push({ source_id: null, dimension: "citation", status: "PENDING", detail: "沒有任何引用可供檢查；待 Bot 02 串接真實法源。" });
  const facts = list(input && input.facts);
  checks.push({ source_id: null, dimension: "case_facts", status: facts.length ? "REQUIRES REVIEW" : "PENDING", detail: facts.length ? "文書引用 " + facts.length + " 項案件事實，須與當事人確認。" : "未提供案件事實。" });
  const summary = { CONFIRMED: 0, "NOT VERIFIED": 0, "REQUIRES REVIEW": 0, REJECTED: 0, PENDING: 0, NOT_APPLICABLE: 0 };
  for (const c of checks) summary[c.status] = (summary[c.status] || 0) + 1;
  let overall = worst(checks.map((c) => c.status).filter((s) => s !== "NOT_APPLICABLE"));
  if (overall === "CONFIRMED") overall = "REQUIRES REVIEW";
  if (!real.length && overall !== "REJECTED") overall = overall === "REQUIRES REVIEW" ? "PENDING" : overall;
  return {
    performed: true,
    dimensions_checked: ["citation", "case_number", "source_url", "version", "content_sha256", "fact_alignment", "case_facts"],
    five_dimensions: ["citation", "case_number", "source_url", "version", "content_sha256+fact_alignment"],
    items,
    checks,
    summary,
    overall_status: overall,
    document_verification_status: overall,
    note: "本檢查只做結構與一致性比對，不會連線查證；任何項目都不會被自動標為 CONFIRMED。",
  };
}

function deadlineBasisText(input) {
  const dls = list(input.procedural_deadlines);
  if (!dls.length) return null;
  return dls.map((d, i) => (i + 1) + ". " + (txt(d && d.label) || "期限 " + (i + 1)) + "：計算依據待確認；待確認條件：起算日、期間長度、法源版本。").join("\n");
}

const engine = await defineEngine({
  engineId: "11-legal-documents",
  name: "11 法律文件生成及引用驗證引擎",
  description: "產生法律文件草稿（含 5 種臺灣實務文件模板）並逐筆執行五面向引用一致性檢查；草稿必附來源引用或 REQUIRES_VERIFIED_CITATION 標記、requires_human_review: true 與非持牌律師聲明。",
  analyze(input, h) {
    const requested = txt(input.requested_document_type);
    const templateId = resolveTemplateId(requested);
    const type = templateId ? TW_DOCUMENT_TEMPLATES[templateId].name : requested || "案件分析意見草稿";
    const facts = list(input.facts);
    const adverse = mergeAdverseFacts(h.extractedAdverse, list(debate(input).adverse_facts));
    const citations = h.legalSources.map((s) => ({ ...s }));
    const consistency = citationConsistencyCheck(citations, input);
    const hasVerified = citations.some((c) => c.verification_status === "VERIFIED_LOCAL_DATASET");
    const citationsText = hasVerified ? "見來源引用（適用性待人工覆核）。" : "法律依據尚待查證（REQUIRES_VERIFIED_CITATION），本草稿不引用任何未經查證的法條或判決。";

    let sections;
    if (templateId) {
      sections = buildTemplateSections(templateId, {
        input,
        facts: facts.map((f) => txt(f.statement)),
        claims: list(input.claims).map((c) => txt(c.statement)),
        evidence: list(input.evidence).map((e) => txt(e.description)),
        adverse: adverse.map((a) => a.description),
        citationsText,
        deadlineBasis: deadlineBasisText(input),
      });
      sections.push({ key: "citation_check", heading: "引用一致性檢查", content: "整體狀態：" + consistency.overall_status + "；逐筆檢查 " + consistency.items.length + " 筆引用。", required: true });
      sections.push({ key: "adverse_facts", heading: "對當事人不利事項", content: adverse.length ? adverse.map((a, i) => (i + 1) + ". " + a.description).join("\n") : "（無）", required: true });
    } else {
      sections = [
        { heading: "一、案件概要", content: txt(input.case_summary) },
        { heading: "二、事實", content: facts.length ? facts.map((f, i) => (i + 1) + ". " + txt(f.statement)).join("\n") : "（未提供事實）" },
        { heading: "三、主張", content: list(input.claims).length ? list(input.claims).map((c, i) => (i + 1) + ". " + txt(c.statement)).join("\n") : "（未提供主張）" },
        { heading: "四、對當事人不利事項", content: adverse.map((a, i) => (i + 1) + ". " + a.description).join("\n") },
        { heading: "五、法律依據", content: citationsText },
        { heading: "六、引用一致性檢查", content: "整體狀態：" + consistency.overall_status + "；檢查 " + consistency.checks.length + " 項。" },
      ];
    }

    const downgraded = citations.map((c) => {
      const item = consistency.items.find((it) => it.source_id === c.source_id);
      if (!item) return c;
      if (item.item_verification_status === "REJECTED") return { ...c, verification_status: REQUIRES_VERIFIED_CITATION, item_verification_status: "REJECTED" };
      if (c.verification_status === "VERIFIED_LOCAL_DATASET" && item.item_verification_status !== "REQUIRES REVIEW") {
        return { ...c, verification_status: REQUIRES_VERIFIED_CITATION, item_verification_status: item.item_verification_status };
      }
      return { ...c, item_verification_status: item.item_verification_status };
    });

    const draft = enforceDocumentCompliance({
      document_type: type,
      template_id: templateId,
      title: type + "（AI 輔助草稿，待人工覆核）",
      sections,
      source_citations: downgraded,
      adverse_facts: adverse,
      citation_consistency_check: consistency,
      verification_status: consistency.overall_status,
      ...(templateId === "attorney_demand_letter" ? { attorney_letter_notice: ATTORNEY_DEMAND_LETTER_NOTICE, requires_licensed_attorney_signature: true } : {}),
    });
    h.trace.add("draft_document", "產生「" + type + "」" + (templateId ? "模板（" + templateId + "）" : "草稿骨架") + "。");
    h.trace.add("citation_consistency_check", "逐筆五面向引用一致性檢查 " + consistency.items.length + " 筆，整體：" + consistency.overall_status + "。");
    h.trace.add("document_guardrail", "已強制 requires_human_review=true、非持牌律師聲明，引用 " + draft.source_citations.length + " 筆。");
    return {
      output: {
        document: draft,
        citation_consistency_check: consistency,
        template_id: templateId,
        available_templates: Object.keys(TW_DOCUMENT_TEMPLATES),
      },
    };
  },
});
export const { engineId, name, description, inputSchema, outputSchema, run } = engine;
