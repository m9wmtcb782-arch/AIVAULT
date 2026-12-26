/**
 * AIVAULT AI Lawyer — Wave 4 UI controller (Bot 04).
 * 1) contract red-flag review panel + timeline conflict / urgent period alert bar
 * 2) 4-role hearing/mediation drill + Taiwan court fee RULE_ONLY card
 * Browser-only; no network calls.
 */
import {
  TW_CONTRACT_REDFLAG_RULES, reviewContractRedFlags, analyzeTimelineAlerts, ruleBadgesHtml, escapeHtml as esc,
  DRILL_ROLES, getDrill, recordDrillAnswer, COURT_FEE_TYPES, calculateCourtFee, COURT_FEE_DISCLAIMER,
} from "../contracts/wave4-contracts.js";

const $ = (id) => document.getElementById(id);
const TIER_LABELS = { DISPLAY_IMAGE: "展示影像", OCR_RESULT: "OCR 辨識結果", CONFIRMED_EVIDENCE: "已確認證據" };
const RISK_LABELS = { high: "高", medium: "中", none: "未發現" };
const ISSUE_LABELS = { chronological_inversion: "時間倒置", missing_or_invalid_date: "日期缺漏或無法解析", same_day_factual_contradiction: "同日矛盾" };

function todayIso() {
  const d = new Date();
  return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
}

export function initWave4({ docs, wave2, wave3 }) {
  const jurisdiction = () => (wave3 && wave3.getJurisdiction ? wave3.getJurisdiction() : ($("ailJurisdiction") && $("ailJurisdiction").value) || "TW");

  /* ---------------- red-flag review ---------------- */
  let lastReview = null;
  function docText(d) { return ((d && d.pages) || []).map((p) => p.text || "").join("\n"); }
  function renderDocOptions() {
    const sel = $("ailRedflagDoc");
    const prev = sel.value;
    const list = (docs && docs.documents) || [];
    sel.innerHTML = '<option value="">選擇要掃描的文件</option>' + list.map((d) => {
      const tier = d.evidenceTier || "DISPLAY_IMAGE";
      return '<option value="' + esc(d.id) + '">' + esc((d.meta && d.meta.name) || d.id) + "［" + esc(TIER_LABELS[tier] || tier) + "］</option>";
    }).join("") + '<option value="__manual__">手動貼上文字（視為未確認）</option>';
    if ([...sel.options].some((o) => o.value === prev)) sel.value = prev;
  }
  function renderReview(result, sourceLabel) {
    lastReview = result;
    const box = $("ailRedflagResult");
    const downgrade = result.downgraded
      ? '<div class="ail-downgrade-warning" data-unconfirmed-downgrade role="alert"><strong>⚠️ 未確認證據降級警示：</strong>' + esc(result.downgraded_reason) + "（來源層級：" + esc(TIER_LABELS[result.input_stage] || result.input_stage || "未確認文字") + "）</div>"
      : '<p class="ail-muted" data-confirmed-source>來源為使用者已確認的證據；掃描結果仍是規則推論，需人工覆核。</p>';
    const items = result.findings.length
      ? result.findings.map((f) => '<li class="ail-redflag-item" data-rule-id="' + esc(f.rule_id) + '" data-risk="' + esc(f.risk_level) + '">'
        + '<div><strong>' + esc(f.label) + '</strong> <span class="ail-risk" data-risk="' + esc(f.risk_level) + '">風險：' + esc(RISK_LABELS[f.risk_level] || f.risk_level) + "</span> " + ruleBadgesHtml() + "</div>"
        + "<p>" + esc(f.risk_explanation) + "</p>"
        + (f.matched_excerpt ? '<p data-excerpt>命中片段：<q>' + esc(f.matched_excerpt) + "</q></p>" : '<p data-missing-elements>' + esc(f.missing_element_explanation) + "</p>")
        + '<p data-revision>修改方向：' + esc(f.revision_direction) + "</p></li>").join("")
      : '<li class="ail-muted">未命中 10 類高風險條款規則。這不代表契約沒有風險，仍需人工審閱。</li>';
    box.innerHTML = '<div class="ail-redflag-head" data-redflag-summary>掃描來源：' + esc(sourceLabel) + " · 命中 " + result.finding_count + " 項 · 最高風險：" + esc(RISK_LABELS[result.highest_risk_level]) + " " + ruleBadgesHtml() + "</div>"
      + downgrade + '<ul class="ail-redflag-list">' + items + "</ul><p class=\"ail-muted\">" + esc(result.note) + "</p>";
  }
  $("ailRedflagScan").addEventListener("click", () => {
    renderDocOptions();
    const id = $("ailRedflagDoc").value;
    if (!id) { $("ailRedflagResult").innerHTML = '<p class="ail-muted">請先選擇文件或手動貼上文字。</p>'; return; }
    if (id === "__manual__") {
      renderReview(reviewContractRedFlags($("ailRedflagManual").value, { tier: null }), "手動貼上文字");
      return;
    }
    const d = ((docs && docs.documents) || []).find((x) => x.id === id);
    if (!d) { $("ailRedflagResult").innerHTML = '<p class="ail-muted">找不到這份文件。</p>'; return; }
    const tier = d.evidenceTier || "DISPLAY_IMAGE";
    const text = docText(d);
    if (!text.trim()) {
      $("ailRedflagResult").innerHTML = (tier !== "CONFIRMED_EVIDENCE" ? '<div class="ail-downgrade-warning" data-unconfirmed-downgrade role="alert"><strong>⚠️ 未確認證據降級警示：</strong>這份文件尚未經使用者確認為 CONFIRMED_EVIDENCE，不能當作已查證的契約證據。</div>' : "")
        + '<p class="ail-muted">這份文件沒有可掃描的文字（展示影像尚未 OCR）。</p>';
      lastReview = null;
      return;
    }
    renderReview(reviewContractRedFlags(text, { tier }), (d.meta && d.meta.name) || d.id);
  });
  $("ailRedflagDoc").addEventListener("change", () => { $("ailRedflagManualWrap").hidden = $("ailRedflagDoc").value !== "__manual__"; });
  if (docs && docs.on) docs.on(() => renderDocOptions());
  $("ailRedflagRules").innerHTML = TW_CONTRACT_REDFLAG_RULES.map((r, i) => '<li data-rule-id="' + r.rule_id + '">' + (i + 1) + ". " + esc(r.label) + ' <span class="ail-risk" data-risk="' + r.risk_level + '">風險：' + RISK_LABELS[r.risk_level] + "</span></li>").join("");
  renderDocOptions();

  /* ---------------- timeline alert bar ---------------- */
  let lastAlerts = null;
  function currentPeriod() {
    const rule = $("ailTwRule");
    if (!rule || !rule.value) return null;
    const dates = Object.fromEntries([...document.querySelectorAll('#ailTwDates input[data-start-key]')].map((i) => [i.getAttribute("data-start-key"), i.value]));
    return { rule_id: rule.value, dates };
  }
  function refreshAlerts() {
    const bar = $("ailTimelineAlerts");
    if (!bar) return null;
    const tl = wave2 && wave2.getTimeline ? wave2.getTimeline() : [];
    const a = analyzeTimelineAlerts(tl, { jurisdiction: jurisdiction(), as_of_date: todayIso(), period: currentPeriod() });
    lastAlerts = a;
    const rows = [];
    for (const i of a.issues) rows.push('<li data-issue-kind="' + i.kind + '"><strong>' + esc(ISSUE_LABELS[i.kind] || i.kind) + "</strong>：" + esc(i.message) + "</li>");
    for (const w of a.urgent_period_warnings) rows.push('<li data-urgent="' + w.urgency + '"><strong>≤30 日急迫期間' + (w.urgency === "overdue" ? "（已過候選末日）" : "") + "</strong>：" + esc(w.message) + "</li>");
    const blocked = a.period_check && a.period_check.tw_period_check_blocked ? '<p class="ail-muted" data-period-blocked>' + esc(a.period_check.notice) + "（不計算臺灣期間警示）</p>" : a.period_check && a.period_check.note ? '<p class="ail-muted">' + esc(a.period_check.note) + "</p>" : "";
    bar.dataset.alertCount = String(a.alert_count);
    bar.innerHTML = '<div class="ail-alert-head"><strong>時間軸衝突與急迫期間預警</strong> ' + ruleBadgesHtml() + "</div>"
      + (rows.length ? '<ul class="ail-alert-list">' + rows.join("") + "</ul>" : '<p class="ail-muted" data-no-alerts>目前未偵測到時間倒置、同日矛盾或 ≤30 日急迫期間。</p>')
      + blocked
      + '<button type="button" class="ail-btn" id="ailJumpRound4" data-jump-round4>前往第 4 輪：證據重新檢查</button>'
      + '<span class="ail-muted" id="ailJumpRound4Status" aria-live="polite"></span>';
    $("ailJumpRound4").addEventListener("click", jumpToRound4);
    return a;
  }
  function jumpToRound4() {
    const view = $("ailAdversarialView");
    const round = view && view.querySelector('details.ail-round[data-round="4"]');
    const status = $("ailJumpRound4Status");
    if (!round) {
      if (view) view.scrollIntoView({ behavior: "smooth", block: "start" });
      if (status) status.textContent = " 第 4 輪尚未載入，請先在六輪交叉攻防檢視器載入結果。";
      return false;
    }
    round.open = true;
    round.scrollIntoView({ behavior: "smooth", block: "center" });
    round.classList.add("ail-round-highlight");
    setTimeout(() => round.classList.remove("ail-round-highlight"), 2500);
    if (status) status.textContent = " 已開啟第 4 輪：證據重新檢查。";
    return true;
  }
  const tlRoot = $("ailTimeline");
  if (tlRoot && typeof MutationObserver === "function") new MutationObserver(() => refreshAlerts()).observe(tlRoot, { childList: true, subtree: true });
  const jurSel = $("ailJurisdiction");
  if (jurSel) jurSel.addEventListener("change", () => { refreshAlerts(); renderFee(); });
  const twRule = $("ailTwRule");
  if (twRule) twRule.addEventListener("change", () => setTimeout(refreshAlerts, 0));
  const twDates = $("ailTwDates");
  if (twDates) { twDates.addEventListener("change", () => setTimeout(refreshAlerts, 0)); if (typeof MutationObserver === "function") new MutationObserver(() => refreshAlerts()).observe(twDates, { childList: true }); }

  /* ---------------- drill ---------------- */
  let drillRole = "judge";
  const drillAnswers = {};
  function drillMaterials() {
    const adverse = [];
    const seen = new Set();
    document.querySelectorAll("#ailAdversarialView [data-adverse-block] li[data-adverse-id]").forEach((li) => {
      const id = li.getAttribute("data-adverse-id");
      if (seen.has(id)) return;
      seen.add(id);
      const clone = li.cloneNode(true);
      clone.querySelectorAll(".ail-origin-badge, .ail-vbadge, .ail-muted").forEach((x) => x.remove());
      const text = clone.textContent.replace(/^[^：]*：/, "").trim();
      adverse.push({ adverse_id: id, description: text });
    });
    const alerts = lastAlerts || {};
    return { adverse_facts: adverse, timeline_issues: alerts.issues || [], urgent_period_warnings: alerts.urgent_period_warnings || [] };
  }
  function renderDrill() {
    const d = getDrill(drillRole, drillMaterials());
    $("ailDrillRoles").innerHTML = DRILL_ROLES.map((r) => '<button type="button" class="ail-btn ail-drill-role' + (r.id === drillRole ? " is-active" : "") + '" data-drill-role="' + r.id + '" aria-pressed="' + (r.id === drillRole) + '">' + esc(r.label) + "</button>").join("");
    $("ailDrillQuestions").innerHTML = '<p class="ail-muted">目前角色：' + esc(d.role.label) + " " + ruleBadgesHtml() + "</p>"
      + '<p class="ail-muted" data-simulation-notice>' + esc(d.simulation_notice) + "</p>"
      + d.questions.map((q, i) => '<fieldset class="ail-drill-q" data-drill-q="' + q.question_id + '"><legend>' + (i + 1) + ". " + esc(q.question) + "</legend>"
        + '<textarea rows="2" data-drill-answer="' + q.question_id + '" aria-label="' + esc(q.question) + '">' + esc((drillAnswers[drillRole] || {})[q.question_id] || "") + "</textarea>"
        + '<p class="ail-drill-tip" data-coaching-tip>提示：' + esc(q.coaching_tip) + "</p></fieldset>").join("")
      + '<p class="ail-muted" data-drill-motions>可考慮的證據調查方向：' + esc(d.evidence_investigation_motions.directions.join("、")) + "。" + esc(d.evidence_investigation_motions.decision_by) + "</p>"
      + '<button type="button" class="ail-btn ail-btn-primary" id="ailDrillSave">儲存演練回答（僅存於本頁）</button><p class="ail-muted" id="ailDrillStatus" aria-live="polite"></p>';
    $("ailDrillSave").addEventListener("click", () => {
      drillAnswers[drillRole] = drillAnswers[drillRole] || {};
      let n = 0;
      for (const q of d.questions) {
        const ta = document.querySelector('[data-drill-answer="' + q.question_id + '"]');
        const rec = recordDrillAnswer(drillRole, q.question_id, ta ? ta.value : "");
        drillAnswers[drillRole][q.question_id] = rec.answer;
        if (rec.answered) n += 1;
      }
      $("ailDrillStatus").textContent = "已儲存 " + n + " 題回答（客戶陳述，NOT VERIFIED）。請再次確認回答屬實，且沒有不利自認風險。";
    });
  }
  $("ailDrillRoles").addEventListener("click", (e) => {
    const b = e.target.closest && e.target.closest("[data-drill-role]");
    if (!b) return;
    drillRole = b.getAttribute("data-drill-role");
    renderDrill();
  });

  /* ---------------- court fee ---------------- */
  function renderFee() {
    const type = $("ailFeeType").value;
    const locked = jurisdiction() !== "TW";
    const t = COURT_FEE_TYPES.find((x) => x.id === type);
    $("ailFeeAmountWrap").hidden = !(t && t.needs_amount);
    $("ailFeeType").disabled = locked;
    $("ailFeeAmount").disabled = locked;
    const card = $("ailFeeCard");
    const scheduleSel = $("ailFeeSchedule");
    const r = calculateCourtFee(type, $("ailFeeAmount").value, { jurisdiction: jurisdiction(), schedule: scheduleSel ? scheduleSel.value : undefined });
    if (scheduleSel) scheduleSel.disabled = locked;
    if (r.locked) {
      card.innerHTML = '<p class="ail-tw-locked" data-fee-locked role="alert">' + esc(r.lock_notice) + "</p>"
        + '<p class="ail-fee-disclaimer" data-fee-disclaimer><strong>' + esc(COURT_FEE_DISCLAIMER) + "</strong></p>";
      return r;
    }
    card.innerHTML = '<div class="ail-tw-head"><strong>' + esc(r.label || "") + '</strong> <span class="ail-rule-badge" data-rule-only>RULE_ONLY</span> <span class="ail-vbadge" data-status="REQUIRES REVIEW">REQUIRES REVIEW</span></div>'
      + (r.fee === null
        ? '<p class="ail-muted" data-fee-missing>請輸入大於 0 的訴訟標的金額。</p>'
        : '<p class="ail-fee-amount" data-fee-result>試算金額：新臺幣 <strong>' + r.fee.toLocaleString("en-US") + "</strong> 元</p>"
          + '<ol class="ail-fee-breakdown" data-fee-breakdown>' + r.breakdown.map((b) => "<li>" + esc(b.bracket) + (b.units_10000 != null ? "（" + b.units_10000 + " 萬元 × 費率 = " + b.fee.toLocaleString("en-US") + " 元" + (b.rounding ? "；" + esc(b.rounding) : "") + "）" : "（" + b.fee.toLocaleString("en-US") + " 元）") + "</li>").join("") + "</ol>")
      + (r.schedule_label ? '<p class="ail-muted" data-fee-schedule>調解級距來源：' + esc(r.schedule_label) + "</p>" : "")
      + '<p class="ail-muted">計算依據：' + esc(r.statute_basis || "") + "（條文內容未由本頁即時查詢，REQUIRES REVIEW）</p>"
      + '<p class="ail-fee-disclaimer" data-fee-disclaimer><strong>' + esc(COURT_FEE_DISCLAIMER) + "</strong></p>";
    return r;
  }
  $("ailFeeType").innerHTML = COURT_FEE_TYPES.map((t) => '<option value="' + t.id + '">' + esc(t.label) + "</option>").join("");
  $("ailFeeType").addEventListener("change", renderFee);
  $("ailFeeAmount").addEventListener("input", renderFee);
  $("ailFeeSchedule").addEventListener("change", renderFee);

  const advRoot = $("ailAdversarialView");
  if (advRoot && typeof MutationObserver === "function") new MutationObserver(() => renderDrill()).observe(advRoot, { childList: true, subtree: true });
  renderDrill();
  renderFee();
  refreshAlerts();
  return { refreshAlerts, jumpToRound4, getLastReview: () => lastReview, getLastAlerts: () => lastAlerts, renderFee, renderDocOptions };
}
