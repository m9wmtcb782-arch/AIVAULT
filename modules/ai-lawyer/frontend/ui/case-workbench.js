import { buildExportAppendix, appendixTextLines, appendixHtml, normalizeExportPlaceholders } from "../contracts/wave5-contracts.js";
/**
 * AIVAULT AI Lawyer — 案件工作台（Bot 04 Wave 2）
 *  - 案件時間軸（Case Timeline）
 *  - 證據清單（Evidence List，三層狀態）
 *  - 5 種文書預覽與匯出（.txt / .md / 列印 PDF），每份匯出必含：
 *      非持牌律師／需人工覆核聲明、模型執行狀態、引用查證狀態摘要。
 * Data stays in the browser (sessionStorage for the timeline). No network calls here.
 */
import {
  VERIFICATION_STATUS_LIST, validateSourceCitation, describeModelExecutionState,
  EVIDENCE_TIERS, EVIDENCE_TIER_LABELS,
} from "../contracts/legal-contracts.js";
import { citationLabel, citationChipHtml } from "./citation-drawer.js";

export const NOT_LICENSED_DISCLAIMER =
  "聲明：本文件由 AIVAULT AI 律師輔助系統產生，本系統為非持牌律師之 AI 輔助工具，內容不構成正式法律意見；所有內容均需由合格人員人工覆核後方可使用。";

/** 5 document types (assignment list). No shared enum for these was found committed by other bots. */
export const DOCUMENT_TYPES = Object.freeze([
  { id: "complaint", label: "起訴狀", en: "Complaint" },
  { id: "answer", label: "答辯狀", en: "Answer / Defense Brief" },
  { id: "attest_letter", label: "存證信函", en: "Legal Attest Letter" },
  { id: "lawyer_letter", label: "律師函", en: "Demand / Lawyer Letter" },
  { id: "settlement", label: "和解書", en: "Settlement Agreement" },
]);

export const TIMELINE_STATUSES = Object.freeze(["待確認", "已確認", "有爭議"]);

export function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

/* ------------------------------------------------------------------ */
/* Timeline                                                            */
/* ------------------------------------------------------------------ */

export function sortTimeline(events, order = "asc") {
  const dir = order === "desc" ? -1 : 1;
  return [...(events || [])].sort((a, b) => {
    const da = a.date || "9999-99-99";
    const db = b.date || "9999-99-99";
    if (da !== db) return da < db ? -dir : dir;
    return ((a.createdAt || 0) - (b.createdAt || 0)) * dir;
  });
}

let tlSeq = 0;
export function makeTimelineEvent({ date = "", title = "", source = "", status = "待確認", origin = "user" } = {}) {
  tlSeq += 1;
  return {
    id: "tl-" + Date.now().toString(36) + "-" + tlSeq,
    date: /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : "",
    title: String(title || "").trim(),
    source: String(source || "").trim(),
    status: TIMELINE_STATUSES.includes(status) ? status : "待確認",
    origin,
    createdAt: Date.now() + tlSeq,
  };
}

/* ------------------------------------------------------------------ */
/* Evidence ledger                                                     */
/* ------------------------------------------------------------------ */

export function evidenceLedgerRows(documents, citationFor) {
  return (documents || []).map((d) => {
    const tier = d.evidenceTier || EVIDENCE_TIERS.DISPLAY_IMAGE;
    return {
      id: d.id,
      name: d.meta && d.meta.name,
      kind: d.kind,
      status: d.status,
      tier,
      tierLabel: EVIDENCE_TIER_LABELS[tier],
      sha256: (d.meta && d.meta.sha256) || null,
      pageCount: Array.isArray(d.pages) ? d.pages.length : 0,
      citations: (d.pages || []).map((p) => (citationFor ? citationFor(d.meta.name, p.pageNumber) : "「" + d.meta.name + "」第 " + p.pageNumber + " 頁")),
      confirmedAt: d.confirmedAt || null,
      canConfirm: d.status === "done" && tier === EVIDENCE_TIERS.OCR_RESULT,
      canUndo: tier === EVIDENCE_TIERS.CONFIRMED_EVIDENCE,
    };
  });
}

/* ------------------------------------------------------------------ */
/* Documents                                                           */
/* ------------------------------------------------------------------ */

const BLANK = "［待填］";

/** Structural templates. Placeholders only — not legal drafting by a model. */
export function buildStructuralDocument(typeId, ctx = {}) {
  const t = DOCUMENT_TYPES.find((x) => x.id === typeId) || DOCUMENT_TYPES[0];
  const summary = ctx.caseSummary ? String(ctx.caseSummary) : BLANK;
  const facts = (ctx.timeline || []).length
    ? ctx.timeline.map((e) => (e.date || "日期未填") + "　" + e.title + (e.source ? "（來源：" + e.source + "）" : "") + "［" + e.status + "］").join("\n")
    : BLANK;
  const evidence = (ctx.confirmedEvidence || []).length
    ? ctx.confirmedEvidence.map((e, i) => (i + 1) + ". " + e.name + "（已確認證據，" + e.pageCount + " 頁）" + (e.citations && e.citations.length ? "：" + e.citations.join("；") : "")).join("\n")
    : "（尚無已確認證據）";
  const adverse = (ctx.adverseFacts || []).length
    ? ctx.adverseFacts.map((a, i) => (i + 1) + ". " + (typeof a === "string" ? a : a.description)).join("\n")
    : "（未記錄）";
  const cites = (ctx.citations || []).length
    ? ctx.citations.map((c, i) => {
      const v = validateSourceCitation(c).citation;
      return (i + 1) + ". " + citationLabel(v) + "［" + v.verification_status + "］" + (v.version_label ? "（版本 " + v.version_label + "）" : "");
    }).join("\n")
    : "（尚無引用；未附來源的法律依據一律 NOT VERIFIED）";

  const heads = {
    complaint: [["當事人", "原告：" + BLANK + "\n被告：" + BLANK], ["訴之聲明", BLANK], ["事實及理由", "案件概要：" + summary + "\n時間軸：\n" + facts]],
    answer: [["當事人", "被告：" + BLANK + "\n原告：" + BLANK], ["答辯聲明", BLANK], ["答辯理由", "案件概要：" + summary + "\n時間軸：\n" + facts]],
    attest_letter: [["寄件人／收件人", "寄件人：" + BLANK + "\n收件人：" + BLANK], ["事由", BLANK], ["內容", "案件概要：" + summary + "\n時間軸：\n" + facts]],
    lawyer_letter: [["受文者", BLANK], ["主旨", BLANK], ["說明", "案件概要：" + summary + "\n時間軸：\n" + facts], ["請於期限內處理", BLANK]],
    settlement: [["和解當事人", "甲方：" + BLANK + "\n乙方：" + BLANK], ["和解事項", BLANK], ["雙方確認事項", "案件概要：" + summary + "\n時間軸：\n" + facts]],
  }[t.id];

  const sections = heads.map(([heading, content], i) => ({ heading: cn(i + 1) + "、" + heading, content }));
  sections.push({ heading: cn(sections.length + 1) + "、證據", content: evidence });
  sections.push({ heading: cn(sections.length + 1) + "、對當事人不利事項（保留不隱藏）", content: adverse });
  sections.push({ heading: cn(sections.length + 1) + "、引用來源", content: cites });
  return {
    document_type: t.label,
    type_id: t.id,
    title: t.label + "（結構範本草稿，待人工覆核）",
    sections,
    source: "structural-template",
    execution_status: "STRUCTURAL_OFFLINE",
  };
}

function cn(n) {
  return ["一", "二", "三", "四", "五", "六", "七", "八", "九", "十"][n - 1] || String(n);
}

/** Accept a backend /api/legal/documents response if it carries a LegalDocumentDraft. */
export function extractBackendDocument(res) {
  if (!res || typeof res !== "object") return null;
  const pools = [res.document, res.data && res.data.document, res.data && res.data.document_draft, res.data && res.data.final_report && res.data.final_report.document_draft];
  const d = pools.find((x) => x && typeof x === "object" && Array.isArray(x.sections));
  if (!d) return null;
  return { ...d, source: "backend", execution_status: res.execution_status || (res.data && res.data.execution_status) || res.verification_mode || null };
}

export function citationSummary(citations) {
  const counts = Object.fromEntries(VERIFICATION_STATUS_LIST.map((s) => [s, 0]));
  const items = (citations || []).map((c) => {
    const v = validateSourceCitation(c);
    const st = v.citation.verification_status;
    counts[st] = (counts[st] || 0) + 1;
    return { label: citationLabel(v.citation), status: st, record_id: v.citation.record_id, version_label: v.citation.version_label };
  });
  return { total: items.length, counts, items };
}

/** Mandatory header/footer lines shared by all exports. */
export function mandatoryNotices({ executionState, citations }) {
  const st = describeModelExecutionState(executionState);
  const sum = citationSummary(citations);
  const modelLine = "模型執行狀態：" + st.state + "（" + st.label + "）" + (st.isRealModel ? "；AI 模型輸出仍需人工覆核。" : "；離線結構流程不等於真實 AI 推理，本草稿為結構範本或未經真實 AI 法律推理產生。");
  const countLine = "引用查證狀態摘要：共 " + sum.total + " 筆；" + VERIFICATION_STATUS_LIST.map((s) => s + " " + sum.counts[s]).join("、");
  const listLines = sum.items.map((it, i) => "  " + (i + 1) + ". " + it.label + "［" + it.status + "］");
  if (!sum.items.length) listLines.push("  （無引用）");
  return { disclaimer: NOT_LICENSED_DISCLAIMER, modelLine, countLine, listLines, summary: sum, state: st };
}

export function exportText(doc, { executionState, citations, format = "txt", generatedAt = new Date().toISOString(), jurisdiction = "TW" } = {}) {
  const n = mandatoryNotices({ executionState, citations });
  const md = format === "md";
  const out = [];
  if (md) {
    out.push("> **" + n.disclaimer + "**", ">", "> " + n.modelLine, ">", "> " + n.countLine, ...n.listLines.map((l) => "> " + l.trim()), "");
    out.push("# " + doc.title, "", "文書類型：" + doc.document_type + "　產生時間：" + generatedAt, "");
    for (const s of doc.sections || []) out.push("## " + s.heading, "", normalizeExportPlaceholders(s.content || ""), "");
    out.push(...appendixTextLines(buildExportAppendix(doc, citations, jurisdiction), true), "");
    out.push("---", "", "**" + n.disclaimer + "**", "", n.modelLine, "", n.countLine, ...n.listLines, "");
  } else {
    const bar = "=".repeat(40);
    out.push(bar, n.disclaimer, n.modelLine, n.countLine, ...n.listLines, bar, "");
    out.push(doc.title, "文書類型：" + doc.document_type + "　產生時間：" + generatedAt, "");
    for (const s of doc.sections || []) out.push(s.heading, normalizeExportPlaceholders(s.content || ""), "");
    out.push(...appendixTextLines(buildExportAppendix(doc, citations, jurisdiction), false), "");
    out.push(bar, n.disclaimer, n.modelLine, n.countLine, ...n.listLines, bar, "");
  }
  return out.join("\n");
}

export function printHtml(doc, { executionState, citations, generatedAt = new Date().toISOString(), jurisdiction = "TW" } = {}) {
  const n = mandatoryNotices({ executionState, citations });
  const notices = '<div class="ail-print-notice"><p><strong>' + esc(n.disclaimer) + "</strong></p><p>" + esc(n.modelLine) + "</p><p>" + esc(n.countLine) + "</p><ul>" + n.listLines.map((l) => "<li>" + esc(l.trim()) + "</li>").join("") + "</ul></div>";
  return notices
    + "<h1>" + esc(doc.title) + "</h1><p>文書類型：" + esc(doc.document_type) + "　產生時間：" + esc(generatedAt) + "</p>"
    + (doc.sections || []).map((s) => "<h2>" + esc(s.heading) + "</h2><pre>" + esc(normalizeExportPlaceholders(s.content || "")) + "</pre>").join("")
    + appendixHtml(buildExportAppendix(doc, citations, jurisdiction))
    + notices;
}

export function downloadText(filename, text, mime = "text/plain;charset=utf-8") {
  const blob = new Blob([text], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(url); a.remove(); }, 1000);
}
