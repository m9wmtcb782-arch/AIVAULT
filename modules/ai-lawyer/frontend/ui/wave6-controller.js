/**
 * AIVAULT AI Lawyer — Wave 6 UI controller (Bot 04).
 * 1) opponent brief structured rebuttal analysis panel
 * 2) fee statute provenance (SHA-256) on the Taiwan court fee card
 * 3) 9-category issue taxonomy selector and issue tree
 * Browser-only; no network calls.
 */
import {
  OPPONENT_BRIEF_TYPES, analyzeOpponentBrief, containsWinRate,
  TW_ISSUE_TAXONOMY, getIssueTaxonomy, matchIssueTaxonomy,
  feeStatuteProvenance,
} from "../contracts/wave6-contracts.js";
import { escapeHtml as esc } from "../contracts/wave4-contracts.js";

const $ = (id) => document.getElementById(id);
const ORIGIN_LABELS = { DOCUMENT_RECORD: "文件記載 DOCUMENT_RECORD", CLIENT_STATEMENT: "當事人轉述 CLIENT_STATEMENT" };

export function initWave6({ docs, wave2, wave3 } = {}) {
  const jurisdiction = () => (wave3 && wave3.getJurisdiction ? wave3.getJurisdiction() : ($("ailJurisdiction") && $("ailJurisdiction").value) || "TW");
  let lastAnalysis = null;

  /* ---------------- opponent brief ---------------- */
  const docSel = $("ailOppDoc");
  function docText(d) { return (d.pages || []).map((p) => p.text || "").join("\n").trim(); }
  function refreshDocOptions() {
    if (!docSel) return;
    const prev = docSel.value;
    const list = ((docs && docs.documents) || []);
    docSel.innerHTML = '<option value="">（選擇已上傳的文件）</option>' + list.map((d) => {
      const t = docText(d);
      return '<option value="' + esc(d.id) + '"' + (t ? "" : " disabled") + ">" + esc((d.meta && d.meta.name) || d.id) + "｜" + esc(d.evidenceTier || "DISPLAY_IMAGE") + (t ? "" : "｜尚無辨識文字") + "</option>";
    }).join("");
    if ([...docSel.options].some((o) => o.value === prev)) docSel.value = prev;
  }
  if (docs && docs.on) docs.on(() => refreshDocOptions());

  function ourEvidence() {
    return ((docs && docs.documents) || []).filter((d) => d.evidenceTier === "CONFIRMED_EVIDENCE").map((d) => ({ id: d.id, description: ((d.meta && d.meta.name) || "") + " " + docText(d) }));
  }

  function badges(tags) {
    return tags.map((t) => '<span class="ail-w6-badge" data-badge="' + esc(t) + '">' + esc(t) + "</span>").join(" ");
  }

  function renderAnalysis(r) {
    const out = $("ailOppResult");
    const claims = r.opponent_claims.length
      ? '<ol class="ail-w6-list" data-opp-claims>' + r.opponent_claims.map((c) => '<li data-claim-id="' + esc(c.claim_id) + '" data-origin="' + esc(c.origin_type) + '">' + esc(c.text)
        + ' <span class="ail-w6-badge" data-origin-badge="' + esc(c.origin_type) + '">' + esc(ORIGIN_LABELS[c.origin_type] || c.origin_type) + '</span> <span class="ail-w6-badge" data-status="' + esc(c.verification_status) + '">' + esc(c.verification_status) + "</span>"
        + (c.denial ? ' <span class="ail-w6-badge" data-denial>否認</span>' : "") + "</li>").join("") + "</ol>"
      : '<p class="ail-muted" data-opp-claims-empty>沒有擷取到對造主張。</p>';
    const auths = r.opponent_cited_authorities.length
      ? '<ul class="ail-w6-list" data-opp-authorities>' + r.opponent_cited_authorities.map((a) => '<li data-authority-id="' + esc(a.authority_id) + '" data-kind="' + esc(a.kind) + '"><mark class="ail-opp-cite" data-tone="' + esc(a.badge_tone) + '">' + esc(a.citation) + '</mark> <span class="ail-muted">' + (a.kind === "statute" ? "法條" : "判決字號") + '</span> <span class="ail-w6-badge ail-nv-badge" data-tone="' + esc(a.badge_tone) + '" data-status="NOT VERIFIED">NOT VERIFIED</span></li>').join("") + "</ul>"
      : '<p class="ail-muted" data-opp-authorities-empty>未偵測到對造引用的法條或判決字號。</p>';
    const conflicts = r.conflicts_with_our_case.length
      ? '<ul class="ail-w6-list" data-opp-conflicts>' + r.conflicts_with_our_case.map((c) => '<li data-conflict-kind="' + esc(c.kind) + '"><strong>' + esc({ date_not_in_our_timeline: "日期不在我方時間軸", amount_mismatch: "金額與我方紀錄不同", factual_denial: "對造否認與我方事實／證據相關" }[c.kind] || c.kind) + "</strong>：" + esc(c.opponent_text)
        + (c.opponent_date ? "（對造日期 " + esc(c.opponent_date) + "）" : "") + (c.opponent_amount_twd != null ? "（對造金額 " + esc(c.opponent_amount_twd) + "；我方紀錄 " + esc((c.our_amounts_twd || []).join("、")) + "）" : "")
        + " " + badges(["AI_INFERENCE", "REQUIRES REVIEW"]) + "</li>").join("") + "</ul>"
      : '<p class="ail-muted" data-opp-conflicts-empty>未偵測到與我方時間軸或已確認證據的衝突（或我方尚無可比對的時間軸／證據）。</p>';
    const reb = '<ol class="ail-w6-list" data-opp-rebuttals>' + r.rebuttal_angles.map((a) => '<li data-angle-id="' + esc(a.angle_id) + '">' + esc(a.suggestion) + " " + badges(["RULE_ONLY", "AI_INFERENCE", "REQUIRES REVIEW"]) + "</li>").join("") + "</ol>";
    const sup = '<ul class="ail-w6-list" data-opp-supplemental>' + r.supplemental_evidence_checklist.map((s) => '<li data-item-id="' + esc(s.item_id) + '">' + esc(s.label) + "（" + esc(s.reason) + "） " + badges(["RULE_ONLY", "AI_INFERENCE", "REQUIRES REVIEW"]) + "</li>").join("") + "</ul>";
    out.innerHTML = '<div class="ail-w6-head" data-opp-origin="' + esc(r.brief_origin_type) + '">書狀類型：' + esc(r.brief_type_label) + "｜來源：" + esc(r.brief_source === "pasted" ? "貼上文字" : "匯入文件" + (r.brief_evidence_stage ? "（" + r.brief_evidence_stage + "）" : "")) + "｜歸屬：" + esc(ORIGIN_LABELS[r.brief_origin_type]) + " " + badges(["RULE_ONLY", "REQUIRES REVIEW"]) + "</div>"
      + (r.unconfirmed_downgrade_notice ? '<p class="ail-warning-strong" data-opp-downgrade role="alert">降級提示：' + esc(r.unconfirmed_downgrade_notice) + "</p>" : "")
      + "<h3>對造主張清單</h3>" + claims
      + "<h3>未查證法條／判決字號</h3>" + auths
      + "<h3>與我方時間軸／證據衝突點</h3>" + conflicts
      + "<h3>反駁角度</h3>" + reb
      + "<h3>補證清單</h3>" + sup
      + '<p class="ail-w6-nowin" data-no-win-rate><strong>無勝訴率</strong>：本分析不提供任何勝訴率或勝敗機率百分比。</p>'
      + '<p class="ail-muted" data-opp-disclaimer>' + esc(r.not_licensed_attorney_disclaimer) + "</p>"
      + (r.jurisdiction !== "TW" ? '<p class="ail-jur-banner" data-opp-non-tw role="alert">' + esc(r.jurisdiction_disclaimer_bundle.cross_border_tw_formula_blocked_warning || "非臺灣法域：須由當地執業律師查證。") + "</p>" : "");
    out.hidden = false;
  }

  function runAnalysis() {
    const status = $("ailOppStatus");
    const mode = ($("ailOppSource") && $("ailOppSource").value) || "pasted";
    const briefType = ($("ailOppType") && $("ailOppType").value) || "other";
    let brief;
    if (mode === "document") {
      const d = ((docs && docs.documents) || []).find((x) => x.id === (docSel && docSel.value));
      if (!d) { status.textContent = "請先選擇一份已上傳且有辨識文字的文件。"; return null; }
      const text = docText(d);
      if (!text) { status.textContent = "這份文件尚無辨識文字，無法分析。"; return null; }
      brief = { brief_text: text, brief_type: briefType, source: "document", brief_id: d.id, evidence_stage: d.evidenceTier || "DISPLAY_IMAGE", confirmed_by_user: d.evidenceTier === "CONFIRMED_EVIDENCE" };
    } else {
      const text = ($("ailOppText") && $("ailOppText").value.trim()) || "";
      if (!text) { status.textContent = "請先貼上對造書狀文字。"; return null; }
      brief = { brief_text: text, brief_type: briefType, source: "pasted" };
    }
    const timeline = wave2 && wave2.getTimeline ? wave2.getTimeline() : [];
    const facts = wave3 && wave3.getFacts ? wave3.getFacts() : [];
    lastAnalysis = analyzeOpponentBrief({ opponent_brief: brief, our_timeline: timeline, our_evidence: ourEvidence(), our_facts: facts }, { jurisdiction: jurisdiction() });
    renderAnalysis(lastAnalysis);
    status.textContent = "已完成結構化分析：對造主張 " + lastAnalysis.opponent_claims.length + " 項、引用 " + lastAnalysis.opponent_cited_authorities.length + " 項、衝突 " + lastAnalysis.conflicts_with_our_case.length + " 項。所有結果需人工覆核。";
    return lastAnalysis;
  }
  if ($("ailOppAnalyze")) $("ailOppAnalyze").addEventListener("click", runAnalysis);
  function syncSource() {
    const mode = $("ailOppSource").value;
    $("ailOppPasteWrap").hidden = mode !== "pasted";
    $("ailOppDocWrap").hidden = mode !== "document";
    refreshDocOptions();
  }
  if ($("ailOppSource")) { $("ailOppSource").addEventListener("change", syncSource); syncSource(); }

  /* ---------------- issue taxonomy ---------------- */
  const taxSel = $("ailIssueCategory");
  function renderTaxonomy() {
    const c = getIssueTaxonomy(taxSel.value);
    const box = $("ailIssueTree");
    if (!c) { box.innerHTML = '<p class="ail-muted">請選擇爭點分類以顯示爭點樹與證據清單。</p>'; return; }
    const nonTw = jurisdiction() !== "TW";
    box.innerHTML = '<div class="ail-w6-head" data-issue-id="' + esc(c.case_type_id) + '"><strong>#' + (TW_ISSUE_TAXONOMY.indexOf(c) + 1) + " " + esc(c.label) + '</strong> <code>' + esc(c.case_type_id) + "</code> " + badges(["RULE_ONLY", "REQUIRES REVIEW"]) + "</div>"
      + (nonTw ? '<p class="ail-jur-banner" data-issue-non-tw role="alert">非臺灣法域：臺灣爭點分類不得當作準據法，須由該法域專業人員覆核。</p>' : "")
      + '<h4>爭點樹</h4><ul class="ail-issue-tree" data-issue-tree>' + c.issue_tree.map((i) => '<li data-issue-node="' + esc(i.issue_id) + '"><strong>' + esc(i.issue_id) + " " + esc(i.label) + "</strong><ul>" + i.sub_issues.map((s) => '<li data-issue-node="' + esc(s.issue_id) + '">' + esc(s.issue_id) + " " + esc(s.label) + "</li>").join("") + "</ul></li>").join("") + "</ul>"
      + '<h4>必要證據清單</h4><ul data-issue-evidence>' + c.required_evidence_checklist.map((e) => '<li data-evidence-id="' + esc(e.evidence_id) + '">' + esc(e.label) + "</li>").join("") + '</ul><p class="ail-muted">文件存在不等於內容真實，仍須人工覆核。</p>'
      + '<h4>常見對造抗辯</h4><ul data-issue-defenses>' + c.common_opponent_defenses.map((d) => "<li>" + esc(d) + "</li>").join("") + "</ul>"
      + '<h4>條文檢索主題</h4><ul data-issue-topics>' + c.statute_lookup_topics.map((t) => "<li>" + esc(t.topic) + ' <span class="ail-muted">（條文內容與版本待 Bot 02 實庫核驗）</span></li>').join("") + "</ul>"
      + '<p class="ail-muted" data-issue-keywords>分類關鍵詞：' + esc(c.keywords.join("、")) + "</p>";
  }
  if (taxSel) {
    taxSel.innerHTML = '<option value="">尚未選擇</option>' + TW_ISSUE_TAXONOMY.map((c, i) => '<option value="' + esc(c.case_type_id) + '">#' + (i + 1) + " " + esc(c.label) + "</option>").join("");
    taxSel.addEventListener("change", renderTaxonomy);
    renderTaxonomy();
  }
  if ($("ailIssueSuggest")) $("ailIssueSuggest").addEventListener("click", () => {
    const text = [($("ailCaseSummary") && $("ailCaseSummary").value) || "", ...(((wave3 && wave3.getFacts && wave3.getFacts()) || []).map((f) => (typeof f === "string" ? f : f.statement || "")))].join("\n");
    const m = matchIssueTaxonomy(text);
    const st = $("ailIssueSuggestStatus");
    if (!m.best_match) { st.textContent = "沒有比對到關鍵詞，請手動選擇分類。"; return; }
    taxSel.value = m.best_match.case_type_id;
    renderTaxonomy();
    st.textContent = "關鍵詞建議：#" + (TW_ISSUE_TAXONOMY.findIndex((c) => c.case_type_id === m.best_match.case_type_id) + 1) + " " + m.best_match.label + "（符合：" + m.best_match.matched_keywords.join("、") + "）。僅供整理爭點，RULE_ONLY / REQUIRES REVIEW。";
  });

  /* ---------------- fee provenance ---------------- */
  function renderFeeProvenance() {
    const box = $("ailFeeProvenance");
    const typeSel = $("ailFeeType");
    if (!box || !typeSel) return;
    if (jurisdiction() !== "TW") { box.innerHTML = ""; box.hidden = true; return; }
    box.hidden = false;
    const p = feeStatuteProvenance(typeSel.value);
    box.innerHTML = '<div class="ail-w6-head" data-fee-provenance="' + esc(p.fee_type) + '"><strong>法條出處</strong> <span class="ail-w6-badge" data-badge="RULE_ONLY">RULE_ONLY</span> <span class="ail-w6-badge ail-nv-badge" data-tone="yellow" data-fee-nv>' + esc(p.verification_marker) + "</span></div>"
      + (p.articles.length
        ? '<ul class="ail-w6-list" data-fee-articles>' + p.articles.map((a) => '<li data-article-key="' + esc(a.article_key) + '">法條依據：' + esc(a.citation) + '<br>SHA-256 摘要：<code class="ail-sha" title="' + esc(a.content_sha256) + '" data-sha256="' + esc(a.content_sha256) + '">' + esc(a.content_sha256) + '</code> <button type="button" class="ail-btn ail-btn-small" data-copy-sha="' + esc(a.content_sha256) + '">複製</button></li>').join("") + "</ul>"
        : '<p class="ail-muted" data-fee-no-snapshot>' + esc(p.missing_note) + "</p>")
      + '<p class="ail-muted">快照：' + esc(p.snapshot_version) + '｜snapshot_sha256：<code class="ail-sha" title="' + esc(p.snapshot_sha256) + '">' + esc(p.snapshot_sha256) + "</code></p>"
      + '<p class="ail-muted" data-fee-verification-note>' + esc(p.verification_note) + "</p>";
  }
  const prov = $("ailFeeProvenance");
  if (prov) prov.addEventListener("click", async (e) => {
    const b = e.target.closest("[data-copy-sha]");
    if (!b) return;
    try { await navigator.clipboard.writeText(b.getAttribute("data-copy-sha")); b.textContent = "已複製"; setTimeout(() => { b.textContent = "複製"; }, 1500); }
    catch (_) { b.textContent = "請手動複製"; }
  });
  if ($("ailFeeType")) $("ailFeeType").addEventListener("change", renderFeeProvenance);

  function refreshAll() { renderFeeProvenance(); if (taxSel) renderTaxonomy(); }
  if ($("ailJurisdiction")) $("ailJurisdiction").addEventListener("change", () => setTimeout(refreshAll, 0));
  refreshDocOptions();
  refreshAll();
  return { runAnalysis, getLastAnalysis: () => lastAnalysis, refreshDocOptions, renderFeeProvenance, containsWinRate, briefTypes: OPPONENT_BRIEF_TYPES };
}
