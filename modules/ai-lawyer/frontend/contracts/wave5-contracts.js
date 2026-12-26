/**
 * AIVAULT AI Lawyer — Wave 5 contracts (Bot 04). Pure logic, no network.
 * - Document export appendix/checklist: aligned to Bot 03 Wave 11
 *   (origin/feat/ai-lawyer-bot03-reasoning, templates/document-export-formatter.mjs; latest eabc7941).
 * - Multi-jurisdiction disclaimers: copied verbatim from Bot 03 Wave 12 i18n/legal-disclaimers.mjs.
 * - Case privacy export / 2-step purge: aligned to Bot 02 Wave 9
 *   (origin/feat/ai-lawyer-bot02-data 8676d17d, case-memory/case-privacy-lifecycle.mjs):
 *   export_version "case-export-v1", scope "(user_id, case_id)", case/timeline/facts/evidence/
 *   debate_rounds/citation_audits/reasoning_audit_snapshots/counts, provenance_manifest(+_valid);
 *   delete requires confirm_case_id === case_id. Bot 02 deletes server rows; this frontend purge
 *   only clears the local browser copy and never calls a server.
 */
import { buildProvenanceManifest, canonicalJson, sha256Hex } from "./wave3-contracts.js";
import { normalizeVerificationStatus } from "./legal-contracts.js";

/* ---------------- disclaimers (Bot 03 Wave 12, verbatim) ---------------- */

export const DISCLAIMER_JURISDICTIONS = Object.freeze(["TW", "US", "JP", "EU", "SG"]);
const STATUSES = ["CONFIRMED", "NOT VERIFIED", "REQUIRES REVIEW", "REJECTED", "PENDING"];
const TW_LABELS = Object.freeze({ CONFIRMED: "已確認", "NOT VERIFIED": "未查證", "REQUIRES REVIEW": "需覆核", REJECTED: "已駁回", PENDING: "待處理" });
const TW_BLOCKED = "跨境提示：臺灣的法定期間、法院費用與爭點分類規則只適用於臺灣法域，本案不適用，已停用；請依本案法域的法律由熟悉該法域的專業人員確認。";

function entry(jurisdiction, locale, label_zh_tw, disclaimer, labels, warning, review) {
  return Object.freeze({
    jurisdiction, locale, label_zh_tw,
    not_licensed_attorney_disclaimer: disclaimer,
    verification_status_labels: Object.freeze({ ...TW_LABELS, ...labels }),
    cross_border_tw_formula_blocked_warning: warning,
    human_review_required_notice: review,
  });
}

export const LEGAL_DISCLAIMER_DICTIONARY = Object.freeze({
  TW: entry("TW", "zh-TW", "臺灣",
    "本內容為 AI 輔助之法律分析草稿，並非由持牌律師提供之法律意見，亦不構成律師與當事人關係；不得冒充持牌律師。使用或提交前必須經合格專業人員人工覆核。",
    {},
    "跨境提示：本案以臺灣法為預設；若涉及外國當事人、外國法、外國法院或境外證據等跨境因素，仍須進行準據法（衝突法則）審查，並由專業人員確認。",
    "本內容必須經合格專業人員人工覆核後才能使用。"),
  US: entry("US", "en-US", "美國",
    "This is an AI-assisted legal analysis draft. It is not legal advice from a licensed attorney and does not create an attorney-client relationship. It must be reviewed by a qualified professional before use.（美國：AI 輔助草稿，非持牌律師意見，須經專業人員覆核。）",
    { CONFIRMED: "Confirmed（已確認）", "NOT VERIFIED": "Not verified（未查證）", "REQUIRES REVIEW": "Requires review（需覆核）", REJECTED: "Rejected（已駁回）", PENDING: "Pending（待處理）" },
    "Cross-border notice: Taiwan statutory-period, court-fee and issue-taxonomy formulas are disabled for this non-Taiwan jurisdiction.（美國法域：臺灣期間、費用與爭點分類規則已停用。）",
    "Human review by a qualified professional is required.（須人工覆核。）"),
  JP: entry("JP", "ja-JP", "日本",
    "本内容はAIによる法的分析の下書きであり、弁護士による法律意見ではなく、弁護士と依頼者の関係を生じさせるものではありません。使用前に有資格の専門家による確認が必要です。（日本：AI 輔助草稿，非律師意見，須經專業人員覆核。）",
    { CONFIRMED: "確認済み（已確認）", "NOT VERIFIED": "未検証（未查證）", "REQUIRES REVIEW": "要確認（需覆核）", REJECTED: "却下（已駁回）", PENDING: "保留中（待處理）" },
    "越境に関する注意：台湾の法定期間・裁判費用・争点分類のルールは、台湾以外の法域では無効化されています。（日本法域：臺灣期間、費用與爭點分類規則已停用。）",
    "有資格の専門家による確認が必要です。（須人工覆核。）"),
  EU: entry("EU", "en-EU", "歐盟",
    "This is an AI-assisted legal analysis draft. It is not legal advice from a qualified lawyer and does not create a lawyer-client relationship. Laws differ between EU Member States; it must be reviewed by a qualified professional in the relevant Member State.（歐盟：AI 輔助草稿，非合格律師意見，各成員國法律不同，須經相關成員國專業人員覆核。）",
    { CONFIRMED: "Confirmed（已確認）", "NOT VERIFIED": "Not verified（未查證）", "REQUIRES REVIEW": "Requires review（需覆核）", REJECTED: "Rejected（已駁回）", PENDING: "Pending（待處理）" },
    "Cross-border notice: Taiwan statutory-period, court-fee and issue-taxonomy formulas are disabled for this non-Taiwan jurisdiction. EU and Member State rules must be checked separately.（歐盟：臺灣期間、費用與爭點分類規則已停用。）",
    "Human review by a qualified professional is required.（須人工覆核。）"),
  SG: entry("SG", "en-SG", "新加坡",
    "This is an AI-assisted legal analysis draft. It is not legal advice from an advocate and solicitor admitted in Singapore and does not create a solicitor-client relationship. It must be reviewed by a qualified professional before use.（新加坡：AI 輔助草稿，非新加坡執業律師意見，須經專業人員覆核。）",
    { CONFIRMED: "Confirmed（已確認）", "NOT VERIFIED": "Not verified（未查證）", "REQUIRES REVIEW": "Requires review（需覆核）", REJECTED: "Rejected（已駁回）", PENDING: "Pending（待處理）" },
    "Cross-border notice: Taiwan statutory-period, court-fee and issue-taxonomy formulas are disabled for this non-Taiwan jurisdiction.（新加坡：臺灣期間、費用與爭點分類規則已停用。）",
    "Human review by a qualified professional is required.（須人工覆核。）"),
});

export const FALLBACK_LEGAL_DISCLAIMERS = Object.freeze({
  ...entry("UNKNOWN", "und", "未知或多法域",
    "This is an AI-assisted legal analysis draft, not advice from a licensed lawyer, and it does not create a lawyer-client relationship. The applicable jurisdiction is unknown or involves multiple jurisdictions; the governing law must be determined and reviewed by a qualified professional.（未知或多法域：AI 輔助草稿，非持牌律師意見，須先確認準據法並經專業人員覆核。）",
    { CONFIRMED: "Confirmed（已確認）", "NOT VERIFIED": "Not verified（未查證）", "REQUIRES REVIEW": "Requires review（需覆核）", REJECTED: "Rejected（已駁回）", PENDING: "Pending（待處理）" },
    TW_BLOCKED + "（未知或多法域時，一律不套用臺灣規則。）",
    "Human review by a qualified professional is required.（須人工覆核。）"),
  fallback: true,
});

export function getLegalDisclaimers(jurisdiction) {
  const code = typeof jurisdiction === "string" ? jurisdiction.trim().toUpperCase() : "";
  const e = LEGAL_DISCLAIMER_DICTIONARY[code];
  if (e) return { ...e, verification_status_labels: { ...e.verification_status_labels }, fallback: false, requested_jurisdiction: jurisdiction ?? null };
  return { ...FALLBACK_LEGAL_DISCLAIMERS, verification_status_labels: { ...FALLBACK_LEGAL_DISCLAIMERS.verification_status_labels }, requested_jurisdiction: jurisdiction ?? null };
}

export function getVerificationStatusLabel(status, jurisdiction = "TW") {
  const d = getLegalDisclaimers(jurisdiction);
  const s = typeof status === "string" ? status.trim().toUpperCase().replace(/_/g, " ") : "";
  const key = STATUSES.find((x) => x === s);
  return { status: key ?? null, label: key ? d.verification_status_labels[key] : "未知狀態（Unknown status）", recognized: Boolean(key), jurisdiction: d.jurisdiction, fallback: d.fallback };
}

/* ---------------- export appendix + placeholder checklist (Bot 03 Wave 11) ---------------- */

export const MISSING_PLACEHOLDER_MARK = "[待補填]";
export const PLACEHOLDER_RE_SOURCE = "（待填）|\\(待填\\)|\\[待填\\]|【待填】|\\[待補填\\]|（待補填）|\\[待補\\]|＿{3,}|_{4,}|［待填］|〔待填〕";
const placeholderRe = () => new RegExp(PLACEHOLDER_RE_SOURCE, "g");
const str = (v) => (typeof v === "string" ? v : v === null || v === undefined ? "" : String(v));

export function citationAppendixRows(citations = []) {
  return (citations || []).filter((c) => c && typeof c === "object").map((c, i) => {
    const vs = normalizeVerificationStatus(c.verification_status);
    const verified = vs === "CONFIRMED";
    return {
      citation_id: str(c.citation_id) || str(c.source_id) || "citation-" + (i + 1),
      citation: str(c.citation) || str(c.title) || "（無引用文字）",
      origin_type: typeof c.origin_type === "string" && c.origin_type ? c.origin_type : "AI_INFERENCE",
      verification_status: vs,
      unverified_mark: verified ? "已查證" : "未查證／待查證（" + vs + "）",
      pending: !verified,
    };
  });
}

/** Scan sections for placeholders; deduplicate by section + context, counting occurrences. */
export function missingPlaceholderChecklist(sections = []) {
  const map = new Map();
  for (const s of sections || []) {
    const lines = str(s && s.content).split("\n");
    lines.forEach((line, li) => {
      const matches = line.match(placeholderRe()) || [];
      if (!matches.length) return;
      const context = line.trim().replace(placeholderRe(), MISSING_PLACEHOLDER_MARK);
      const key = str(s.heading) + "\u0000" + context;
      if (map.has(key)) { map.get(key).occurrences += matches.length; return; }
      map.set(key, {
        placeholder_id: "ph-" + (map.size + 1),
        mark: MISSING_PLACEHOLDER_MARK,
        original_mark: matches[0],
        section_heading: s.heading ?? null,
        line_number: li + 1,
        context,
        occurrences: matches.length,
      });
    });
  }
  return [...map.values()];
}

export function normalizeExportPlaceholders(text) {
  return str(text).replace(placeholderRe(), MISSING_PLACEHOLDER_MARK);
}

export function buildExportAppendix(doc, citations = [], jurisdiction = "TW") {
  const rows = citationAppendixRows(citations);
  const checklist = missingPlaceholderChecklist((doc && doc.sections) || []);
  const d = getLegalDisclaimers(jurisdiction);
  return { citation_appendix: rows, missing_placeholders_checklist: checklist, jurisdiction: d.jurisdiction, jurisdiction_disclaimer_bundle: d };
}

export function appendixTextLines(appendix, md) {
  const d = appendix.jurisdiction_disclaimer_bundle;
  const lines = [];
  lines.push(md ? "## 引用查證附錄" : "【引用查證附錄】");
  if (!appendix.citation_appendix.length) lines.push("（本文件沒有引用紀錄）");
  else {
    if (md) { lines.push("| citation_id | 引用 | origin_type | verification_status | 標示 |"); lines.push("|---|---|---|---|---|"); }
    else lines.push("citation_id | 引用 | origin_type | verification_status | 標示");
    for (const c of appendix.citation_appendix) {
      const label = getVerificationStatusLabel(c.verification_status, d.jurisdiction).label;
      const cells = [c.citation_id, c.citation.replace(/\|/g, "／"), c.origin_type, c.verification_status + "（" + label + "）", c.unverified_mark];
      lines.push(md ? "| " + cells.join(" | ") + " |" : cells.join(" | "));
    }
  }
  lines.push("");
  lines.push(md ? "## 待補填欄位清單" : "【待補填欄位清單】");
  const cl = appendix.missing_placeholders_checklist;
  if (!cl.length) lines.push("（沒有待補填欄位）");
  for (const x of cl) lines.push((md ? "- " : "") + MISSING_PLACEHOLDER_MARK + " " + x.placeholder_id + "｜" + (x.section_heading ?? "") + "｜" + x.context + (x.occurrences > 1 ? "（共 " + x.occurrences + " 處）" : ""));
  if (cl.length) lines.push("提出或寄送前，請當事人與覆核律師逐項補齊以上欄位。");
  lines.push("");
  lines.push((md ? "> " : "【法域聲明 ") + "法域：" + d.jurisdiction + "（" + d.label_zh_tw + "）" + (md ? "" : "】"));
  lines.push((md ? "> " : "") + d.not_licensed_attorney_disclaimer);
  lines.push((md ? "> " : "") + d.cross_border_tw_formula_blocked_warning);
  lines.push((md ? "> " : "") + d.human_review_required_notice);
  return lines;
}

export function appendixHtml(appendix) {
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const d = appendix.jurisdiction_disclaimer_bundle;
  const rows = appendix.citation_appendix.map((c) => "<tr data-citation-id=\"" + esc(c.citation_id) + "\"><td>" + esc(c.citation_id) + "</td><td>" + esc(c.citation) + "</td><td>" + esc(c.origin_type) + "</td><td>" + esc(c.verification_status) + "（" + esc(getVerificationStatusLabel(c.verification_status, d.jurisdiction).label) + "）</td><td data-unverified=\"" + c.pending + "\">" + esc(c.unverified_mark) + "</td></tr>").join("");
  const cl = appendix.missing_placeholders_checklist;
  return '<section class="ail-export-appendix" data-export-appendix>'
    + "<h2>引用查證附錄</h2>"
    + (rows ? '<table class="ail-appendix-table"><thead><tr><th>citation_id</th><th>引用</th><th>origin_type</th><th>verification_status</th><th>標示</th></tr></thead><tbody>' + rows + "</tbody></table>" : "<p>（本文件沒有引用紀錄）</p>")
    + "<h2>待補填欄位清單</h2>"
    + (cl.length ? "<ul data-placeholder-checklist>" + cl.map((x) => "<li>" + esc(MISSING_PLACEHOLDER_MARK + " " + x.placeholder_id + "｜" + (x.section_heading ?? "") + "｜" + x.context + (x.occurrences > 1 ? "（共 " + x.occurrences + " 處）" : "")) + "</li>").join("") + "</ul><p>提出或寄送前，請當事人與覆核律師逐項補齊以上欄位。</p>" : "<p>（沒有待補填欄位）</p>")
    + '<div class="ail-print-notice" data-jurisdiction-disclaimer="' + esc(d.jurisdiction) + '"><p>法域：' + esc(d.jurisdiction) + "（" + esc(d.label_zh_tw) + "）</p><p>" + esc(d.not_licensed_attorney_disclaimer) + "</p><p>" + esc(d.cross_border_tw_formula_blocked_warning) + "</p><p>" + esc(d.human_review_required_notice) + "</p></div>"
    + "</section>";
}

/* ---------------- case privacy export + 2-step purge (aligned to Bot 02 Wave 9 case-export-v1) ---------------- */

export const CASE_ARCHIVE_VERSION = "bot04-case-privacy-export-v1";
export const LOCAL_ARCHIVE_NOTICE = "本檔為本機（瀏覽器）產生的單一案件封存，僅供當事人保存與查閱；產生過程沒有寫入任何線上資料庫，也不代表任何內容已經查證。";
export const PURGE_CONFIRM_PHRASE = "清除本案本機暫存";
export const BOT02_EXPORT_VERSION = "case-export-v1";
/** Local browser case id used when no server case exists (offline preview). */
export const LOCAL_CASE_ID = "local-browser-case";

export const CASE_STORAGE_KEYS = Object.freeze([
  "aivault.ai-lawyer.timeline.v1",
  "aivault.ai-lawyer.wave3.facts.v1",
]);

export async function buildCasePrivacyArchive(data = {}, { exportedAt = new Date().toISOString() } = {}) {
  const manifest = await buildProvenanceManifest({
    citations: data.citations || [],
    evidence: data.evidence || [],
    generated_at: exportedAt,
  });
  const archive = {
    archive_version: CASE_ARCHIVE_VERSION,
    exported_at: exportedAt,
    storage_scope: "local_client_side_only",
    online_database_writes: 0,
    local_archive_notice: LOCAL_ARCHIVE_NOTICE,
    export_version: BOT02_EXPORT_VERSION,
    scope: "(user_id, case_id)",
    user_id: data.user_id ?? null,
    case_id: data.case_id ?? LOCAL_CASE_ID,
    case: {
      id: data.case_id ?? LOCAL_CASE_ID,
      jurisdiction: data.jurisdiction || "TW",
      summary: data.case_summary ?? null,
      model_execution_state: data.execution_status || "STRUCTURAL_OFFLINE",
      storage: "local_browser",
    },
    case_metadata: {
      case_id: data.case_id ?? LOCAL_CASE_ID,
      jurisdiction: data.jurisdiction || "TW",
      case_summary: data.case_summary ?? null,
      model_execution_state: data.execution_status || "STRUCTURAL_OFFLINE",
    },
    intake: data.intake ?? null,
    facts: data.facts || [],
    timeline: data.timeline || [],
    evidence: (data.evidence || []).map((e) => ({ ...e, unconfirmed_ocr: e.evidence_tier === "OCR_RESULT" })),
    evidence_records: data.evidence || [],
    debate_rounds: data.adversarial_rounds || [],
    citation_audits: data.citation_audits || data.citations || [],
    reasoning_audit_snapshots: data.reasoning_audit_snapshots || [],
    counts: {
      facts: (data.facts || []).length,
      evidence: (data.evidence || []).length,
      debate_rounds: (data.adversarial_rounds || []).length,
      citation_audits: (data.citation_audits || data.citations || []).length,
      reasoning_audit_snapshots: (data.reasoning_audit_snapshots || []).length,
      timeline: (data.timeline || []).length,
    },
    provenance_manifest_valid: typeof manifest.manifest_sha256 === "string" && manifest.manifest_sha256.length === 64,
    citations: data.citations || [],
    adversarial_rounds: data.adversarial_rounds || [],
    provenance_manifest: manifest,
    manifest_sha256: manifest.manifest_sha256,
    requires_human_review: true,
  };
  archive.archive_sha256 = await sha256Hex(canonicalJson(archive));
  return archive;
}

/**
 * Accepted confirmation values: the phrase, or the case id (Bot 02 Wave 9 confirm_case_id === case_id).
 */
export function purgeConfirmMatches(phrase, caseId = null) {
  const v = String(phrase ?? "").trim();
  if (!v) return false;
  if (v === PURGE_CONFIRM_PHRASE) return true;
  return v === String(caseId || LOCAL_CASE_ID);
}

/** Step 2 unlock rule: checkbox checked AND phrase (or case id) typed exactly. */
export function purgeStep2Unlocked({ checked = false, phrase = "", caseId = null } = {}) {
  return checked === true && purgeConfirmMatches(phrase, caseId);
}

/** Remove this case's keys from the given storages. Returns removed keys. Never touches network or DB. */
export function purgeCaseLocalData(storages = []) {
  const removed = [];
  for (const s of storages) {
    if (!s) continue;
    for (const k of CASE_STORAGE_KEYS) {
      try { if (s.getItem(k) !== null) { s.removeItem(k); removed.push(k); } } catch (_) { /* storage unavailable */ }
    }
  }
  return removed;
}
