/**
 * AIVAULT AI Lawyer — Wave 7 UI controller (Bot 04).
 * 1) TW statutory period statute provenance (Bot 02 Wave 13 snapshot SHA-256; Wave 8: 抗告 12/12 IN_SNAPSHOT, NOT VERIFIED)
 * 2) one-tap anonymized demo case bar (fictional) + reset
 * Browser-only; no network calls, no online DB writes.
 */
import { makeTimelineEvent } from "./case-workbench.js";
import { escapeHtml as esc } from "../contracts/wave4-contracts.js";
import { DEMO_CASES, DEMO_LABEL, getDemoCase, periodStatuteProvenance } from "../contracts/wave7-contracts.js";

const $ = (id) => document.getElementById(id);

export function initWave7({ docs, wave2, wave3, wave4, wave6 } = {}) {
  const jurisdiction = () => (wave3 && wave3.getJurisdiction ? wave3.getJurisdiction() : ($("ailJurisdiction") && $("ailJurisdiction").value) || "TW");
  let activeDemo = null;

  /* ---------------- period provenance ---------------- */
  function renderPeriodProvenance() {
    const box = $("ailTwPeriodProvenance");
    const ruleSel = $("ailTwRule");
    if (!box || !ruleSel) return;
    const p = periodStatuteProvenance(ruleSel.value, jurisdiction());
    if (p.locked) {
      box.innerHTML = '<p class="ail-tw-locked" data-period-provenance-locked>' + esc(p.lock_notice) + "</p>";
      box.dataset.locked = "true";
      return;
    }
    box.dataset.locked = "false";
    const rows = p.articles.map((a) => {
      const cite = a.citation || (a.law_name + a.article_no_raw);
      if (a.snapshot_status === "PENDING") {
        return '<li data-period-article="' + esc(a.law_name + a.article_no_raw) + '" data-snapshot-status="PENDING">法條依據：' + esc(cite) + ' <span class="ail-w6-badge" data-badge="RULE_ONLY">RULE_ONLY</span> <span class="ail-w6-badge ail-pending-badge" data-status="PENDING">PENDING（待官方快照核驗）</span><br><span class="ail-muted" data-no-sha>SHA-256 摘要：尚無（待官方快照核驗，不提供推測值）</span></li>';
      }
      return '<li data-period-article="' + esc(a.key) + '" data-snapshot-status="IN_SNAPSHOT">法條依據：' + esc(cite) + '<br>SHA-256 摘要：<code class="ail-sha" title="' + esc(a.content_sha256) + '" data-sha256="' + esc(a.content_sha256) + '">' + esc(a.content_sha256) + '</code> <button type="button" class="ail-btn ail-btn-small" data-copy-sha="' + esc(a.content_sha256) + '">複製</button> <span class="ail-w6-badge" data-badge="RULE_ONLY">RULE_ONLY</span> <span class="ail-w6-badge ail-nv-badge" data-tone="yellow" data-period-nv>NOT VERIFIED（待公報人工複核）</span></li>';
    }).join("");
    box.innerHTML = '<div class="ail-w6-head" data-period-provenance="' + esc(p.rule_id) + '"><strong>法條出處（Bot 02 Wave 13 期間法條快照）</strong></div>'
      + '<ul class="ail-w6-list" data-period-articles>' + rows + "</ul>"
      + (p.note ? '<p class="ail-muted" data-period-note>' + esc(p.note) + "</p>" : "")
      + '<p class="ail-muted">快照：' + esc(p.snapshot_version) + "｜snapshot_sha256：<code class=\"ail-sha\" title=\"" + esc(p.snapshot_sha256) + "\">" + esc(p.snapshot_sha256) + "</code></p>";
  }
  const provBox = $("ailTwPeriodProvenance");
  if (provBox) provBox.addEventListener("click", async (e) => {
    const b = e.target.closest("[data-copy-sha]");
    if (!b) return;
    try { await navigator.clipboard.writeText(b.getAttribute("data-copy-sha")); b.textContent = "已複製"; setTimeout(() => { b.textContent = "複製"; }, 1500); }
    catch (_) { b.textContent = "請手動複製"; }
  });
  if ($("ailTwRule")) $("ailTwRule").addEventListener("change", () => setTimeout(renderPeriodProvenance, 0));
  if ($("ailJurisdiction")) $("ailJurisdiction").addEventListener("change", () => setTimeout(renderPeriodProvenance, 0));

  /* ---------------- demo bar ---------------- */
  const status = $("ailDemoStatus");
  function setStatus(text) { if (status) status.textContent = text; }
  function fire(el, type) { if (el) el.dispatchEvent(new Event(type, { bubbles: true })); }

  function showDemoFacts(demo) {
    const box = $("ailDemoFacts");
    if (!box) return;
    if (!demo) { box.innerHTML = ""; box.hidden = true; return; }
    box.hidden = false;
    box.innerHTML = '<p class="ail-demo-label" data-demo-label>' + esc(DEMO_LABEL) + "</p><ul data-demo-facts>" + demo.facts.map((f) => '<li data-origin="' + esc(f.origin_type) + '">' + esc(f.statement) + ' <span class="ail-w6-badge" data-origin-badge="CLIENT_STATEMENT">CLIENT_STATEMENT</span> <span class="ail-w6-badge" data-status="NOT VERIFIED">NOT VERIFIED</span> <span class="ail-w6-badge" data-demo-tag>' + esc(DEMO_LABEL) + "</span></li>").join("") + "</ul>"
      + (Array.isArray(demo.evidence_checklist) && demo.evidence_checklist.length ? '<div class="ail-demo-evidence" data-demo-evidence><p class="ail-demo-evidence-title"><strong>範例證據清單（待蒐集，NOT VERIFIED）</strong></p><ul data-demo-evidence-list>' + demo.evidence_checklist.map((e) => '<li>' + esc(e) + ' <span class="ail-w6-badge" data-status="NOT VERIFIED">NOT VERIFIED</span></li>').join("") + "</ul></div>" : "");
  }

  function loadDemo(id) {
    const demo = getDemoCase(id);
    if (!demo) return null;
    activeDemo = demo;
    // jurisdiction back to TW so TW cards are usable
    const jur = $("ailJurisdiction");
    if (jur && jur.value !== "TW") { jur.value = "TW"; fire(jur, "change"); }
    // summary
    if ($("ailCaseSummary")) { $("ailCaseSummary").value = demo.case_summary; fire($("ailCaseSummary"), "input"); }
    showDemoFacts(demo);
    // timeline: replace with demo events
    if (wave2 && wave2.clearTimeline) wave2.clearTimeline();
    if (wave2 && wave2.addTimelineEvents) wave2.addTimelineEvents(demo.timeline.map((e) => ({ ...makeTimelineEvent({ date: e.date, title: e.title, source: e.source, status: "待確認", origin: "demo_fictional" }), origin_type: "CLIENT_STATEMENT", verification_status: "NOT VERIFIED", demo_label: DEMO_LABEL })));
    // contract red flags (manual, unconfirmed)
    if (wave4 && wave4.renderDocOptions) wave4.renderDocOptions();
    if ($("ailRedflagDoc")) { $("ailRedflagDoc").value = "__manual__"; fire($("ailRedflagDoc"), "change"); }
    if ($("ailRedflagManual")) $("ailRedflagManual").value = demo.contract_text;
    if ($("ailRedflagScan")) $("ailRedflagScan").click();
    // opponent brief (pasted -> CLIENT_STATEMENT)
    if ($("ailOppSource")) { $("ailOppSource").value = "pasted"; fire($("ailOppSource"), "change"); }
    if ($("ailOppType")) $("ailOppType").value = demo.opponent_brief.brief_type;
    if ($("ailOppText")) $("ailOppText").value = demo.opponent_brief.text;
    if (wave6 && wave6.runAnalysis) wave6.runAnalysis();
    // issue category
    if ($("ailIssueCategory")) { $("ailIssueCategory").value = demo.issue_category; fire($("ailIssueCategory"), "change"); }
    // limitation
    if ($("ailTwRule")) {
      $("ailTwRule").value = demo.limitation.rule_id;
      fire($("ailTwRule"), "change");
      for (const [k, v] of Object.entries(demo.limitation.dates)) {
        const inp = document.querySelector('#ailTwDates input[data-start-key="' + k + '"]');
        if (inp) { inp.value = v; fire(inp, "change"); }
      }
    }
    // fee
    if ($("ailFeeType")) { $("ailFeeType").value = demo.fee.type; fire($("ailFeeType"), "change"); }
    if ($("ailFeeAmount")) { $("ailFeeAmount").value = demo.fee.amount; fire($("ailFeeAmount"), "input"); }
    // document preview
    const tabs = document.querySelectorAll(".ail-doc-type");
    if (tabs.length) tabs[Math.min(demo.document_type_index, tabs.length - 1)].click();
    if (wave2 && wave2.renderDocPreview) wave2.renderDocPreview();
    if (wave4 && wave4.refreshAlerts) wave4.refreshAlerts();
    renderPeriodProvenance();
    document.querySelectorAll("[data-demo-case]").forEach((b) => b.setAttribute("aria-pressed", b.getAttribute("data-demo-case") === id ? "true" : "false"));
    const banner = $("ailDemoActive");
    if (banner) { banner.hidden = false; banner.textContent = "目前載入：" + demo.button_label + "｜" + DEMO_LABEL + "。所有內容標示為 CLIENT_STATEMENT / NOT VERIFIED，不會自動確認為 CONFIRMED。"; }
    setStatus("已載入「" + demo.button_label + "」" + DEMO_LABEL + "：案件概要、事實、時間軸、契約紅旗、對造書狀、爭點分類、法定期間與裁判費已帶入。");
    return demo;
  }

  function resetDemo() {
    activeDemo = null;
    if (wave2 && wave2.clearTimeline) wave2.clearTimeline();
    for (const id of ["ailCaseSummary", "ailRedflagManual", "ailOppText", "ailFeeAmount", "ailTlDate", "ailTlTitle", "ailTlSource"]) if ($(id)) $(id).value = "";
    if ($("ailCaseSummary")) fire($("ailCaseSummary"), "input");
    if ($("ailRedflagDoc")) { $("ailRedflagDoc").value = ""; fire($("ailRedflagDoc"), "change"); }
    if ($("ailRedflagResult")) $("ailRedflagResult").innerHTML = '<p class="ail-muted">尚未掃描。只有「已確認證據」的文字可視為已確認來源；其他來源會顯示降級警示。</p>';
    if ($("ailOppSource")) { $("ailOppSource").value = "pasted"; fire($("ailOppSource"), "change"); }
    if ($("ailOppType")) $("ailOppType").selectedIndex = 0;
    if ($("ailOppResult")) { $("ailOppResult").innerHTML = ""; $("ailOppResult").hidden = true; }
    if ($("ailOppStatus")) $("ailOppStatus").textContent = "";
    if ($("ailIssueCategory")) { $("ailIssueCategory").value = ""; fire($("ailIssueCategory"), "change"); }
    if ($("ailIssueSuggestStatus")) $("ailIssueSuggestStatus").textContent = "";
    if ($("ailTwRule")) { $("ailTwRule").selectedIndex = 0; fire($("ailTwRule"), "change"); }
    document.querySelectorAll("#ailTwDates input").forEach((i) => { i.value = ""; });
    if ($("ailTwRule")) fire($("ailTwRule"), "change");
    if ($("ailFeeType")) { $("ailFeeType").selectedIndex = 0; fire($("ailFeeType"), "change"); }
    const tabs = document.querySelectorAll(".ail-doc-type");
    if (tabs.length) tabs[0].click();
    if (wave2 && wave2.renderDocPreview) wave2.renderDocPreview();
    if (wave4 && wave4.refreshAlerts) wave4.refreshAlerts();
    showDemoFacts(null);
    renderPeriodProvenance();
    document.querySelectorAll("[data-demo-case]").forEach((b) => b.setAttribute("aria-pressed", "false"));
    if ($("ailDemoActive")) { $("ailDemoActive").hidden = true; $("ailDemoActive").textContent = ""; }
    setStatus("已清空重來：範例帶入的欄位與面板已回到空白狀態。此操作只影響本頁，沒有寫入任何線上資料庫。保密同意與各項法律聲明維持不變。");
  }

  document.querySelectorAll("[data-demo-case]").forEach((b) => b.addEventListener("click", () => loadDemo(b.getAttribute("data-demo-case"))));
  if ($("ailDemoReset")) $("ailDemoReset").addEventListener("click", resetDemo);
  renderPeriodProvenance();
  return { loadDemo, resetDemo, renderPeriodProvenance, getActiveDemo: () => activeDemo, demoCases: DEMO_CASES.map((c) => c.demo_id) };
}
