/**
 * AIVAULT AI Lawyer — Wave 5 UI controller (Bot 04).
 * 1) document export appendix is rendered by wave2/case-workbench using wave5-contracts
 * 2) jurisdiction-linked disclaimers (header, documents, hearing drill)
 * 3) case privacy export + 2-step local purge
 * No network calls, no online DB writes.
 */
import {
  getLegalDisclaimers, getVerificationStatusLabel, buildCasePrivacyArchive, purgeStep2Unlocked, purgeCaseLocalData,
  PURGE_CONFIRM_PHRASE, LOCAL_ARCHIVE_NOTICE, LOCAL_CASE_ID,
} from "../contracts/wave5-contracts.js";
import { downloadText } from "./case-workbench.js";

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

export function initWave5({ docs, wave2, wave3, getModelState }) {
  const jurisdiction = () => (wave3 && wave3.getJurisdiction ? wave3.getJurisdiction() : ($("ailJurisdiction") && $("ailJurisdiction").value) || "TW");
  if (wave2 && wave2.setJurisdictionGetter) wave2.setJurisdictionGetter(jurisdiction);

  /* ---------------- jurisdiction-linked disclaimers ---------------- */
  function disclaimerBlock(d, where) {
    const nonTw = d.jurisdiction !== "TW";
    return '<div class="ail-jur-disclaimer" data-jurisdiction-disclaimer="' + esc(d.jurisdiction) + '" data-disclaimer-where="' + where + '">'
      + '<p><span class="ail-jur-badge" data-jurisdiction-badge="' + esc(d.jurisdiction) + '">法域 ' + esc(d.jurisdiction) + "（" + esc(d.label_zh_tw) + "）</span></p>"
      + "<p>" + esc(d.not_licensed_attorney_disclaimer) + "</p>"
      + (where === "header" || nonTw ? '<p class="ail-jur-cross">' + esc(d.cross_border_tw_formula_blocked_warning) + "</p>" : "")
      + '<p class="ail-muted">' + esc(d.human_review_required_notice) + "</p>"
      + '<p class="ail-muted" data-status-labels>查證狀態標示：' + ["CONFIRMED", "NOT VERIFIED", "REQUIRES REVIEW", "REJECTED", "PENDING"].map((s) => esc(s + "＝" + getVerificationStatusLabel(s, d.jurisdiction).label)).join("；") + "</p>"
      + "</div>";
  }
  function applyJurisdictionDisclaimers() {
    const d = getLegalDisclaimers(jurisdiction());
    const header = $("ailHeaderJurisdictionDisclaimer");
    if (header) header.innerHTML = disclaimerBlock(d, "header");
    const badge = $("ailHeaderJurisdictionBadge");
    if (badge) { badge.textContent = "法域 " + d.jurisdiction + "（" + d.label_zh_tw + "）"; badge.dataset.jurisdictionBadge = d.jurisdiction; }
    const docBox = $("ailDocJurisdictionDisclaimer");
    if (docBox) docBox.innerHTML = disclaimerBlock(d, "documents");
    const drill = $("ailDrillJurisdictionDisclaimer");
    if (drill) {
      drill.innerHTML = disclaimerBlock(d, "hearing")
        + (d.jurisdiction !== "TW" ? '<p class="ail-jur-banner" data-drill-non-tw-warning role="alert">非臺灣法域：本演練題目依臺灣程序用語產生，僅供準備參考，須由當地執業律師查證。</p>' : "");
    }
    if (wave2 && wave2.renderDocPreview) wave2.renderDocPreview();
    return d;
  }
  const jurSel = $("ailJurisdiction");
  if (jurSel) jurSel.addEventListener("change", () => applyJurisdictionDisclaimers());

  /* ---------------- privacy export ---------------- */
  function evidenceRecords() {
    return ((docs && docs.documents) || []).map((d) => ({
      id: d.id,
      file_name: (d.meta && d.meta.name) || null,
      evidence_tier: d.evidenceTier || "DISPLAY_IMAGE",
      content_sha256: (d.meta && d.meta.sha256) || null,
      confirmed_by_user: d.evidenceTier === "CONFIRMED_EVIDENCE" ? "user" : null,
      confirmed_at: d.evidenceTier === "CONFIRMED_EVIDENCE" ? d.confirmedAt || null : null,
      page_count: (d.pages || []).length,
    }));
  }
  async function buildArchive() {
    const debate = wave2 && wave2.getDebate ? wave2.getDebate() : null;
    const session = wave3 && wave3.getSession ? wave3.getSession() : null;
    const serverCaseId = docs && typeof docs.getCaseId === "function" ? docs.getCaseId() : null;
    return buildCasePrivacyArchive({
      case_id: serverCaseId || LOCAL_CASE_ID,
      jurisdiction: jurisdiction(),
      case_summary: $("ailCaseSummary") ? $("ailCaseSummary").value.trim() || null : null,
      execution_status: getModelState ? getModelState() : "STRUCTURAL_OFFLINE",
      intake: session ? { stage: session.stage, turn: session.turn, case_category: session.case_category, case_fields: session.case_fields, evidence_notes: session.evidence_notes, adverse_facts: session.adverse_facts, execution_status: session.execution_status } : null,
      facts: wave3 && wave3.getFacts ? wave3.getFacts() : [],
      timeline: wave2 && wave2.getTimeline ? wave2.getTimeline() : [],
      evidence: evidenceRecords(),
      citations: wave2 && wave2.getCitations ? wave2.getCitations() : [],
      adversarial_rounds: debate && Array.isArray(debate.rounds) ? debate.rounds : [],
    });
  }
  $("ailPrivacyExport").addEventListener("click", async () => {
    const status = $("ailPrivacyStatus");
    try {
      const archive = await buildArchive();
      const stamp = archive.exported_at.replace(/[:.]/g, "-");
      downloadText("ai-lawyer-case-privacy-export-" + stamp + ".json", JSON.stringify(archive, null, 2) + "\n", "application/json;charset=utf-8");
      status.textContent = "已匯出本案完整紀錄（含 provenance-manifest-v1）。manifest_sha256：" + archive.manifest_sha256 + "；匯出時間：" + archive.exported_at + "。" + LOCAL_ARCHIVE_NOTICE;
      status.dataset.manifestSha256 = archive.manifest_sha256;
    } catch (err) {
      status.textContent = "匯出失敗：" + (err && err.message ? err.message : String(err));
    }
  });

  /* ---------------- 2-step purge ---------------- */
  const panel = $("ailPurgePanel");
  const check = $("ailPurgeCheck");
  const phrase = $("ailPurgePhrase");
  const finalBtn = $("ailPurgeFinal");
  function currentCaseId() {
    const id = docs && typeof docs.getCaseId === "function" ? docs.getCaseId() : null;
    return id || LOCAL_CASE_ID;
  }
  function updateUnlock() {
    finalBtn.disabled = !purgeStep2Unlocked({ checked: check.checked, phrase: phrase.value, caseId: currentCaseId() });
    const hint = $("ailPurgeCaseIdHint");
    if (hint) hint.textContent = currentCaseId();
  }
  function step2Ok() { return purgeStep2Unlocked({ checked: check.checked, phrase: phrase.value, caseId: currentCaseId() }); }
  $("ailPurgeStart").addEventListener("click", () => {
    panel.hidden = false;
    check.checked = false;
    phrase.value = "";
    updateUnlock();
    $("ailPurgeAudit").textContent = "";
    check.focus();
  });
  $("ailPurgeCancel").addEventListener("click", () => { panel.hidden = true; });
  check.addEventListener("change", updateUnlock);
  phrase.addEventListener("input", updateUnlock);
  finalBtn.addEventListener("click", () => {
    if (!step2Ok()) return;
    const storages = [];
    try { storages.push(sessionStorage); } catch (_) { /* unavailable */ }
    try { storages.push(localStorage); } catch (_) { /* unavailable */ }
    const removed = purgeCaseLocalData(storages);
    if (wave2 && wave2.clearTimeline) wave2.clearTimeline();
    // Reload clears in-memory intake, facts and drill state; the audit notice is shown after reload.
    try { sessionStorage.setItem("aivault.ai-lawyer.purge.notice.v1", JSON.stringify({ at: new Date().toISOString(), removed })); } catch (_) { /* noop */ }
    location.reload();
  });
  try {
    const n = JSON.parse(sessionStorage.getItem("aivault.ai-lawyer.purge.notice.v1") || "null");
    if (n) {
      sessionStorage.removeItem("aivault.ai-lawyer.purge.notice.v1");
      $("ailPurgeAudit").textContent = "已清除本案本機暫存（" + n.at + "）。移除的本機儲存鍵：" + (n.removed.length ? n.removed.join("、") : "無（原本就沒有已儲存的本案資料）") + "。記憶體中的時間軸、問診與事實清單已重設。此操作只影響這個瀏覽器，沒有寫入或刪除任何線上資料庫資料。";
      $("ailPurgeAudit").hidden = false;
    }
  } catch (_) { /* noop */ }

  applyJurisdictionDisclaimers();
  return { applyJurisdictionDisclaimers, buildArchive, getJurisdiction: jurisdiction, PURGE_CONFIRM_PHRASE };
}
