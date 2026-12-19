import { getLegalDisclaimers } from "../i18n/legal-disclaimers.mjs";
/**
 * Wave 11：法律文件多格式匯出與引用附錄。
 *
 * 將引擎 11 產生的文件（或 tw-legal-documents 模板輸出）轉成 Markdown、純文字與列印結構。
 * 三種格式都包含：開頭與結尾的非持牌律師聲明、引用查證附錄表、[待補填] 欄位清單。
 * 純函式、零網路。
 */
import { NOT_LICENSED_ATTORNEY_DISCLAIMER } from "../core/guardrails.mjs";

export const MISSING_PLACEHOLDER_MARK = "[待補填]";
export const DOCUMENT_EXPORT_FORMATS = Object.freeze(["markdown", "plain_text", "print_structure"]);

const list = (v) => (Array.isArray(v) ? v : []);
const str = (v) => (typeof v === "string" ? v : v === null || v === undefined ? "" : String(v));
const PLACEHOLDER_RE = /（待填）|\(待填\)|\[待填\]|【待填】|\[待補填\]|（待補填）|\[待補\]|＿{3,}|_{4,}/g;

function unwrap(doc) {
  const d = doc && typeof doc === "object" ? doc : {};
  if (d.document && typeof d.document === "object") return d.document;
  if (d.output && d.output.document && typeof d.output.document === "object") return d.output.document;
  return d;
}

function originOf(c) {
  if (c && typeof c.origin_type === "string" && c.origin_type) return c.origin_type;
  return "AI_INFERENCE";
}

function citationRows(d) {
  const src = [...list(d.source_citations), ...list(d.citations), ...list(d.legal_sources)];
  return src.filter((c) => c && typeof c === "object").map((c, i) => {
    const vs = str(c.verification_status) || "NOT VERIFIED";
    const verified = vs === "CONFIRMED";
    return {
      citation_id: str(c.citation_id) || str(c.source_id) || "citation-" + (i + 1),
      citation: str(c.citation) || str(c.title) || "（無引用文字）",
      origin_type: originOf(c),
      verification_status: vs,
      unverified_mark: verified ? "已查證" : "未查證／待查證（" + vs + "）",
      pending: !verified,
    };
  });
}

function placeholders(sections) {
  const out = [];
  for (const s of sections) {
    const lines = str(s.content).split("\n");
    lines.forEach((line, li) => {
      const matches = line.match(PLACEHOLDER_RE) || [];
      matches.forEach((_, k) => out.push({
        placeholder_id: "ph-" + (out.length + 1),
        mark: MISSING_PLACEHOLDER_MARK,
        original_mark: matches[k],
        section_key: s.key ?? null,
        section_heading: s.heading ?? null,
        line_number: li + 1,
        context: line.trim().replace(PLACEHOLDER_RE, MISSING_PLACEHOLDER_MARK),
      }));
    });
  }
  return out;
}

function normalize(doc, options = {}) {
  const d = unwrap(doc);
  const sections = list(d.sections).map((s, i) => typeof s === "string" ? { key: "s" + (i + 1), heading: s, content: "" } : { key: s.key ?? "s" + (i + 1), heading: str(s.heading ?? s.title) || "第 " + (i + 1) + " 節", content: typeof s.content === "string" ? s.content : list(s.content ?? s.items).map(str).join("\n") });
  const disclaimer = str(options.not_licensed_attorney_disclaimer) || NOT_LICENSED_ATTORNEY_DISCLAIMER;
  const jurisdiction = str(d.jurisdiction) || str(options.jurisdiction) || "TW";
  return {
    document_type: str(d.document_type) || "法律文件草稿",
    template_id: d.template_id ?? null,
    title: str(d.title) || str(d.document_type) || "法律文件草稿",
    header_disclaimer: disclaimer,
    sections,
    citation_appendix: citationRows(d),
    missing_placeholders_checklist: placeholders(sections),
    footer_disclaimer: disclaimer,
    attorney_letter_notice: d.attorney_letter_notice ?? null,
    requires_human_review: true,
    verification_status: "REQUIRES REVIEW",
    execution_status: "RULE_ONLY",
    external_calls: 0,
    jurisdiction,
    jurisdiction_disclaimer_bundle: getLegalDisclaimers(jurisdiction),
  };
}

export function formatDocumentPrintStructure(doc, options = {}) {
  return normalize(doc, options);
}

function appendixLines(p, md) {
  const lines = [];
  lines.push(md ? "## 引用查證附錄" : "【引用查證附錄】");
  if (!p.citation_appendix.length) lines.push("（本文件沒有引用紀錄）");
  else {
    if (md) { lines.push("| citation_id | 引用 | origin_type | verification_status | 標示 |"); lines.push("|---|---|---|---|---|"); }
    else lines.push("citation_id | 引用 | origin_type | verification_status | 標示");
    for (const c of p.citation_appendix) {
      const cells = [c.citation_id, c.citation.replace(/\|/g, "／"), c.origin_type, c.verification_status, c.unverified_mark];
      lines.push(md ? "| " + cells.join(" | ") + " |" : cells.join(" | "));
    }
  }
  return lines;
}

function checklistLines(p, md) {
  const lines = [md ? "## 待補填欄位清單" : "【待補填欄位清單】"];
  if (!p.missing_placeholders_checklist.length) lines.push("（沒有待補填欄位）");
  for (const x of p.missing_placeholders_checklist) lines.push((md ? "- " : "") + MISSING_PLACEHOLDER_MARK + " " + x.placeholder_id + "｜" + (x.section_heading ?? "") + "｜" + x.context);
  if (p.missing_placeholders_checklist.length) lines.push("提出或寄送前，請當事人與覆核律師逐項補齊以上欄位。");
  return lines;
}

export function formatDocumentMarkdown(doc, options = {}) {
  const p = normalize(doc, options);
  const out = ["> " + p.header_disclaimer, "", "# " + p.title, ""];
  if (p.attorney_letter_notice) out.push("> " + p.attorney_letter_notice, "");
  for (const s of p.sections) out.push("## " + s.heading, "", s.content.replace(PLACEHOLDER_RE, MISSING_PLACEHOLDER_MARK), "");
  out.push(...appendixLines(p, true), "", ...checklistLines(p, true), "", "> " + p.footer_disclaimer, "");
  return out.join("\n");
}

export function formatDocumentPlainText(doc, options = {}) {
  const p = normalize(doc, options);
  const out = ["【聲明】" + p.header_disclaimer, "", p.title, "=".repeat(Math.max(4, p.title.length))];
  if (p.attorney_letter_notice) out.push("【律師函標註】" + p.attorney_letter_notice);
  for (const s of p.sections) out.push("", s.heading, "-".repeat(Math.max(2, s.heading.length)), s.content.replace(PLACEHOLDER_RE, MISSING_PLACEHOLDER_MARK));
  out.push("", ...appendixLines(p, false), "", ...checklistLines(p, false), "", "【聲明】" + p.footer_disclaimer, "");
  return out.join("\n");
}

export function exportLegalDocument(doc, options = {}) {
  const format = options.format || "all";
  const norm = normalize(doc, options);
  const base = { document_type: norm.document_type, format, jurisdiction: norm.jurisdiction, jurisdiction_disclaimer_bundle: norm.jurisdiction_disclaimer_bundle, requires_human_review: true, verification_status: "REQUIRES REVIEW", execution_status: "RULE_ONLY", external_calls: 0 };
  if (format === "markdown") return { ...base, markdown: formatDocumentMarkdown(doc, options) };
  if (format === "plain_text" || format === "text") return { ...base, plain_text: formatDocumentPlainText(doc, options) };
  if (format === "print_structure") return { ...base, print_structure: formatDocumentPrintStructure(doc, options) };
  return { ...base, format: "all", markdown: formatDocumentMarkdown(doc, options), plain_text: formatDocumentPlainText(doc, options), print_structure: formatDocumentPrintStructure(doc, options) };
}
