/**
 * AIVAULT AI Lawyer — Wave 3 UI controller (Bot 04).
 * 1) three-source attribution badges + 6-stage intake guidance
 * 2) audit snapshot / provenance manifest / QM-01..QM-08 / PII-masked report export
 * 3) jurisdiction switch warning + TW RULE_ONLY statutory period card
 * Browser-only data; no network calls.
 */
import {
  ORIGIN_NOTE, INTERVIEW_STAGES, INTERVIEW_STAGE_LABELS, CASE_CATEGORY_LABELS,
  normalizeAttribution, attributionBadgesHtml, createInterviewSession, advanceInterviewTurn, stageProgress, normalizeCaseCategory,
  buildVerificationReport, reportToJson, reportToMarkdown, DEFAULT_NON_ATTORNEY_DISCLAIMER,
  JURISDICTIONS, DEFAULT_JURISDICTION, NON_TW_WARNING, checkTwFormulaApplicability,
  TW_STATUTORY_PERIOD_RULES, calculateStatutoryPeriod,
} from "../contracts/wave3-contracts.js";
import { makeTimelineEvent, downloadText } from "./case-workbench.js";

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const FACTS_KEY = "aivault.ai-lawyer.wave3.facts.v1";
const DISCLAIMER = DEFAULT_NON_ATTORNEY_DISCLAIMER;

function readJson(key, fallback) { try { const v = JSON.parse(sessionStorage.getItem(key) || "null"); return v ?? fallback; } catch (_) { return fallback; } }
function writeJson(key, v) { try { sessionStorage.setItem(key, JSON.stringify(v)); } catch (_) { /* storage unavailable */ } }

export function initWave3({ docs, wave2, getModelState }) {
  /* ---------------- facts list ---------------- */
  let facts = readJson(FACTS_KEY, []);
  if (!Array.isArray(facts)) facts = [];

  function evidenceEntries() {
    return ((docs && docs.documents) || []).map((d) => {
      const tier = d.evidenceTier || "DISPLAY_IMAGE";
      return {
        id: d.id,
        file_name: (d.meta && d.meta.name) || d.name || d.id,
        evidence_tier: tier,
        content_sha256: (d.meta && d.meta.sha256) || d.sha256 || null,
        text: tier === "DISPLAY_IMAGE" ? null : ((d.pages || []).map((p) => p.text || "").join("\n") || null),
        confirmed_by_user: tier === "CONFIRMED_EVIDENCE" ? "user" : null,
        confirmed_at: tier === "CONFIRMED_EVIDENCE" ? (d.confirmedAt || null) : null,
        origin_type: "DOCUMENT_RECORD",
        source_ref_id: "document:" + d.id,
        verification_status: tier === "CONFIRMED_EVIDENCE" ? "REQUIRES REVIEW" : "NOT VERIFIED",
      };
    });
  }

  function renderFacts() {
    const list = $("ailFactsList");
    if (!list) return;
    const ev = evidenceEntries();
    const items = [
      ...facts.map((f) => ({ kind: "事實", text: f.statement + (f.date ? "（" + f.date + "）" : ""), a: normalizeAttribution(f) })),
      ...ev.map((e) => ({ kind: "證據", text: e.file_name + "［" + e.evidence_tier + "］", a: normalizeAttribution(e) })),
    ];
    list.innerHTML = items.length
      ? items.map((it, i) => '<li class="ail-fact-item" data-fact-index="' + i + '"><span class="ail-fact-kind">' + esc(it.kind) + "</span> " + esc(it.text) + " " + attributionBadgesHtml(it.a) + "</li>").join("")
      : '<li class="ail-muted">尚無事實。回答下方問診問題後會同步到這裡，並標記為「客戶陳述」。</li>';
  }

  /* ---------------- adverse / reasoning badges ---------------- */
  function decorateAdverse() {
    const root = $("ailAdversarialView");
    if (!root) return;
    root.querySelectorAll("li[data-adverse-id]").forEach((li) => {
      if (li.querySelector(".ail-origin-badge")) return;
      const basisEl = [...li.querySelectorAll(".ail-muted")].map((x) => x.textContent).find((t) => t.startsWith("依據："));
      const basis = basisEl ? basisEl.slice(3).trim() : null;
      const origin = basis === "client_statement" ? "CLIENT_STATEMENT" : "AI_INFERENCE";
      const a = normalizeAttribution({ origin_type: origin, source_ref_id: "adversarial:" + li.getAttribute("data-adverse-id"), verification_status: "NOT VERIFIED" });
      li.insertAdjacentHTML("beforeend", ' <span class="ail-adv-origin">' + attributionBadgesHtml(a) + "</span>");
    });
  }

  function decorateTimeline() {
    const list = $("ailTimeline");
    if (!list) return;
    const tl = timelineEvents();
    list.querySelectorAll("li[data-tl]").forEach((li) => {
      li.querySelectorAll(".ail-origin-badge, .ail-vbadge").forEach((b) => b.remove());
      const ev = Array.isArray(tl) ? tl.find((x) => x && x.id === li.getAttribute("data-tl")) : null;
      if (!ev || !ev.origin_type) return;
      li.insertAdjacentHTML("beforeend", " " + attributionBadgesHtml(normalizeAttribution(ev)));
    });
  }

  function addTimelineFromInterview(items) {
    if (!items.length) return 0;
    const events = items.map((t) => {
      const ev = makeTimelineEvent({ date: t.date || "", title: t.description || "（問診回答）", source: "律師問診 " + t.source_ref_id, status: "待確認", origin: "interview" });
      ev.origin_type = "CLIENT_STATEMENT";
      ev.source_ref_id = t.source_ref_id;
      ev.verification_status = "NOT VERIFIED";
      return ev;
    });
    const n = wave2 && wave2.addTimelineEvents ? wave2.addTimelineEvents(events) : 0;
    decorateTimeline();
    return n;
  }

  function timelineEvents() { return wave2 && wave2.getTimeline ? wave2.getTimeline() : []; }

  /* ---------------- intake panel ---------------- */
  let session = createInterviewSession({});
  let lastSync = null;

  function renderIntake() {
    const prog = $("ailIntakeProgress");
    prog.innerHTML = stageProgress(session).map((p, i) => '<li data-stage="' + p.stage + '" data-state="' + p.state + '"><span class="ail-stage-no">' + (i + 1) + "</span> " + esc(p.label) + ' <code>' + p.stage + "</code></li>").join("");
    $("ailIntakeStage").textContent = "目前階段：" + INTERVIEW_STAGE_LABELS[session.stage] + "（" + session.stage + "）· 第 " + (session.turn + 1) + " 輪";
    const form = $("ailIntakeForm");
    const qs = session.current_questions || [];
    form.innerHTML = qs.length
      ? qs.map((q) => '<fieldset class="ail-intake-q" data-qid="' + esc(q.question_id) + '"><legend>' + esc(q.question) + "</legend>"
        + '<textarea rows="2" data-answer="' + esc(q.question_id) + '" aria-label="' + esc(q.question) + '"></textarea>'
        + '<label class="ail-intake-date">日期（若有）<input type="date" data-date="' + esc(q.question_id) + '"></label>'
        + '<label class="ail-intake-skip"><input type="checkbox" data-skip="' + esc(q.question_id) + '"> 略過此題</label></fieldset>').join("")
        + '<button type="submit" class="ail-btn ail-btn-primary" id="ailIntakeSubmit">送出回答並同步</button>'
      : '<p class="ail-intake-ready" data-ready-for-reasoning>問診已完成不利事實確認，可進入推理。<strong>這不代表已產生法律結論</strong>，後續分析仍需人工覆核。</p>';
    const cat = $("ailIntakeCategory");
    if (session.case_category && cat.value !== session.case_category) cat.value = session.case_category;
    $("ailIntakeSync").textContent = lastSync || "";
  }

  $("ailIntakeCategory").addEventListener("change", (e) => {
    const c = normalizeCaseCategory(e.target.value);
    if (session.turn === 0) { session = createInterviewSession({ case_category: c }); }
    else { session.case_category = c || session.case_category; }
    renderIntake();
  });

  $("ailIntakeForm").addEventListener("submit", (e) => {
    e.preventDefault();
    const answers = (session.current_questions || []).map((q) => {
      const ta = document.querySelector('[data-answer="' + q.question_id + '"]');
      const dt = document.querySelector('[data-date="' + q.question_id + '"]');
      const sk = document.querySelector('[data-skip="' + q.question_id + '"]');
      return { question_id: q.question_id, answer: ta ? ta.value : "", date: dt ? dt.value : "", skip: !!(sk && sk.checked) };
    });
    if (!answers.some((a) => a.skip || String(a.answer).trim() || a.date)) { $("ailIntakeSync").textContent = "請至少回答一題、填入日期或勾選略過。"; return; }
    const before = session.stage;
    const r = advanceInterviewTurn(session, answers);
    session = r.session;
    for (const f of r.synced.facts) facts.push(f);
    writeJson(FACTS_KEY, facts);
    const tlAdded = addTimelineFromInterview(r.synced.timeline);
    renderFacts();
    lastSync = "已同步：事實清單 +" + r.synced.facts.length + " 筆、案件時間軸 +" + tlAdded + " 筆"
      + (before !== session.stage ? "；階段 " + before + " → " + session.stage : "")
      + "。問診回答一律標記為客戶陳述（CLIENT_STATEMENT），狀態 NOT VERIFIED。";
    renderIntake();
  });

  $("ailIntakeReset").addEventListener("click", () => {
    session = createInterviewSession({ case_category: normalizeCaseCategory($("ailIntakeCategory").value) });
    lastSync = "已重新開始問診（已同步的事實與時間軸保留）。";
    renderIntake();
  });

  /* ---------------- audit / export ---------------- */
  let lastReport = null;
  function caseContext() {
    return { party_names: $("ailMaskPartyNames").value.split(/[、,，\n]/).map((s) => s.trim()).filter(Boolean) };
  }
  function provenanceEntries() {
    const adv = [...document.querySelectorAll("#ailAdversarialView li[data-adverse-id]")].map((li) => {
      const b = li.querySelector(".ail-origin-badge");
      return { origin_type: b ? b.getAttribute("data-origin") : null, source_ref_id: "adversarial:" + li.getAttribute("data-adverse-id"), verification_status: "NOT VERIFIED" };
    });
    const tl = timelineEvents();
    const tlEntries = (Array.isArray(tl) ? tl : []).map((t) => ({ origin_type: t.origin_type || "CLIENT_STATEMENT", source_ref_id: t.source_ref_id || "timeline:" + t.id }));
    return [...facts.map((f) => normalizeAttribution(f)), ...evidenceEntries().map((e) => normalizeAttribution(e)), ...adv, ...tlEntries];
  }
  function debateAdverse() {
    const ids = [...document.querySelectorAll("#ailAdversarialView [data-adverse-block] li[data-adverse-id]")].map((li) => li.getAttribute("data-adverse-id"));
    const first = document.querySelector('#ailAdversarialView [data-round="1"]');
    const firstRound = first ? [...first.querySelectorAll("[data-adverse-block]:not([data-adverse-summary]) li[data-adverse-id]")].map((li) => li.getAttribute("data-adverse-id")) : [];
    return { first: firstRound.length ? firstRound : ids, final: [...new Set([...ids, ...session.adverse_facts.map((a) => a.adverse_id)])] };
  }
  async function refreshAudit() {
    const status = $("ailAuditStatus");
    status.textContent = "計算中…";
    try {
      const cites = wave2 && wave2.getCitations ? wave2.getCitations() : [];
      const adv = debateAdverse();
      const report = await buildVerificationReport({
        jurisdiction,
        execution_status: getModelState ? getModelState() : "STRUCTURAL_OFFLINE",
        ai_reasoning_performed: false,
        facts,
        timeline: timelineEvents(),
        evidence: evidenceEntries(),
        adverse_facts: session.adverse_facts,
        citations: cites,
        interview: { stage: session.stage, turn: session.turn, case_category: session.case_category, execution_status: session.execution_status },
        non_attorney_disclaimer: DISCLAIMER,
        provenance_entries: provenanceEntries(),
        adverse_first_round_ids: adv.first,
        adverse_final_ids: adv.final,
      }, { caseContext: caseContext(), generatedAt: new Date().toISOString() });
      lastReport = report;
      const s = report.snapshot;
      $("ailSnapshotSha").textContent = report.snapshot_sha256;
      $("ailSnapshotVerify").textContent = report.quality_metrics.metrics.deterministic_hash_integrity.value ? "雜湊驗證：一致" : "雜湊驗證：不一致";
      const m = s.provenance_manifest;
      const rows = [
        ...m.layers.layer1_fixed_legal_knowledge.map((e) => ["L1 固定法律知識", e.record_id, e.source_id, e.content_sha256, e.verification_status]),
        ...m.layers.layer2_live_research.map((e) => ["L2 公開研究", e.record_id, e.source_id, e.content_sha256, e.verification_status]),
        ...m.layers.layer3_case_memory.evidence.map((e) => ["L3 證據", e.evidence_id, e.evidence_tier, e.content_sha256, e.unconfirmed_ocr ? "OCR 未確認" : ""]),
      ];
      $("ailManifestSha").textContent = m.manifest_sha256;
      $("ailManifestTable").innerHTML = rows.length
        ? '<table class="ail-manifest-table"><thead><tr><th>層</th><th>ID</th><th>來源／層級</th><th>content_sha256</th><th>狀態</th></tr></thead><tbody>'
          + rows.map((r) => "<tr>" + r.map((c) => '<td><code>' + esc(c ?? "—") + "</code></td>").join("") + "</tr>").join("") + "</tbody></table>"
        : '<p class="ail-muted">目前沒有引用來源或證據紀錄。</p>';
      const qm = report.quality_metrics;
      $("ailQualityMetrics").innerHTML = '<table class="ail-qm-table"><tbody>'
        + Object.entries(qm.metrics).map(([name, x]) => '<tr data-qm="' + x.code + '"><th>' + x.code + "</th><td>" + esc(name) + "</td><td data-qm-value>" + esc(String(x.value)) + "</td></tr>").join("")
        + '</tbody></table><p class="ail-muted">overall_score：' + qm.overall_score + "（純規則計算，RULE_ONLY）</p>";
      $("ailPiiSummary").textContent = "去個資：已遮蔽 " + (s.pii_masking_summary ? s.pii_masking_summary.masked_string_count : 0) + " 段文字"
        + (s.pii_masking_summary && s.pii_masking_summary.masked_types.length ? "（" + s.pii_masking_summary.masked_types.join("、") + "）" : "");
      status.textContent = "已更新稽核快照。模型執行狀態：" + report.model_execution_state;
    } catch (err) {
      status.textContent = "無法計算稽核快照：" + (err && err.message ? err.message : String(err));
    }
    return lastReport;
  }
  $("ailAuditRefresh").addEventListener("click", () => { refreshAudit(); });
  async function exportReport(format) {
    const report = await refreshAudit();
    if (!report) return;
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    if (format === "json") downloadText("ai-lawyer-verification-report-" + stamp + ".json", reportToJson(report), "application/json;charset=utf-8");
    else downloadText("ai-lawyer-verification-report-" + stamp + ".md", reportToMarkdown(report), "text/markdown;charset=utf-8");
    $("ailAuditStatus").textContent = "已匯出去個資查證報告（." + format + "）。";
  }
  $("ailExportReportJson").addEventListener("click", () => { exportReport("json"); });
  $("ailExportReportMd").addEventListener("click", () => { exportReport("md"); });

  /* ---------------- jurisdiction + TW statutory card ---------------- */
  let jurisdiction = DEFAULT_JURISDICTION;
  const sel = $("ailJurisdiction");
  sel.innerHTML = JURISDICTIONS.map((j) => '<option value="' + j.code + '">' + j.code + "　" + esc(j.name) + "</option>").join("");
  sel.value = DEFAULT_JURISDICTION;

  function renderTwCard() {
    const ruleId = $("ailTwRule").value;
    const rule = TW_STATUTORY_PERIOD_RULES[ruleId];
    const keys = [...new Set(rule.periods.map((p) => p.start_key))];
    const labels = Object.fromEntries(rule.periods.map((p) => [p.start_key, p.start_label]));
    const box = $("ailTwDates");
    const prev = Object.fromEntries([...box.querySelectorAll("input")].map((i) => [i.getAttribute("data-start-key"), i.value]));
    box.innerHTML = keys.map((k) => '<label>' + esc(labels[k]) + '（' + k + '）<input type="date" data-start-key="' + k + '" value="' + esc(prev[k] || "") + '"></label>').join("");
    const dates = Object.fromEntries([...box.querySelectorAll("input")].map((i) => [i.getAttribute("data-start-key"), i.value]));
    const lockedNow = !checkTwFormulaApplicability(jurisdiction).tw_formula_allowed;
    box.querySelectorAll("input").forEach((i) => { i.disabled = lockedNow; });
    const r = calculateStatutoryPeriod(ruleId, dates, { jurisdiction });
    const card = $("ailTwPeriodCard");
    if (r.tw_formula_blocked) {
      card.innerHTML = '<p class="ail-tw-locked" data-tw-locked>臺灣法定期間公式已停用（' + esc(NON_TW_WARNING) + "）。</p>";
      card.setAttribute("aria-disabled", "true");
      return;
    }
    card.removeAttribute("aria-disabled");
    card.innerHTML = '<div class="ail-tw-head"><strong>' + esc(r.label) + '</strong> <span class="ail-rule-badge" data-rule-only>RULE_ONLY</span> <span class="ail-vbadge" data-status="' + esc(r.verification_status) + '">' + esc(r.verification_status) + "</span></div>"
      + '<dl class="ail-tw-dl">'
      + "<dt>計算依據</dt><dd data-calc-basis>" + esc(r.calculation_basis.formula) + "<ul>" + r.calculation_basis.calendar_arithmetic.map((a) => "<li>" + esc(a) + "</li>").join("") + "</ul></dd>"
      + "<dt>候選日期</dt><dd data-candidates>" + r.candidate_periods.map((c) => esc(c.period + "：" + (c.candidate_end_date || "未計算（缺起算日）"))).join("；") + "</dd>"
      + "<dt>條文出處</dt><dd data-statute-ref>" + r.statute_ref.map((s) => esc(s.label) + "（" + esc(s.verification_status) + "，未即時查詢法規資料庫）").join("；") + "</dd>"
      + "<dt>5 項待查證條件</dt><dd><ol data-pending-conditions>" + r.pending_verification_conditions.map((c) => "<li>" + esc(c) + "</li>").join("") + "</ol></dd>"
      + "</dl>"
      + '<p class="ail-tw-disclaimer" data-non-final-disclaimer><strong>非最終法律期限聲明：</strong>' + esc(r.non_conclusive_notice) + "</p>";
  }

  function applyJurisdiction() {
    const check = checkTwFormulaApplicability(jurisdiction);
    const banner = $("ailJurisdictionBanner");
    const locked = !check.tw_formula_allowed;
    banner.hidden = !locked;
    banner.textContent = locked ? NON_TW_WARNING : "";
    $("ailTwPeriodPanel").dataset.locked = locked ? "true" : "false";
    $("ailTwPeriodPanel").querySelectorAll("select, input, button").forEach((el) => { el.disabled = locked; });
    $("ailJurisdictionCurrent").textContent = "目前法域：" + jurisdiction + (jurisdiction === "TW" ? "（臺灣）" : "");
    renderTwCard();
    // renderTwCard may rebuild date inputs, so lock them after rendering.
    $("ailTwPeriodPanel").querySelectorAll("select, input, button").forEach((el) => { el.disabled = locked; });
  }
  sel.addEventListener("change", () => { jurisdiction = sel.value || DEFAULT_JURISDICTION; applyJurisdiction(); });
  $("ailTwRule").innerHTML = Object.values(TW_STATUTORY_PERIOD_RULES).map((r) => '<option value="' + r.rule_id + '">' + esc(r.label) + "</option>").join("");
  $("ailTwRule").addEventListener("change", renderTwCard);
  $("ailTwDates").addEventListener("change", renderTwCard);

  /* ---------------- observers & init ---------------- */
  const advRoot = $("ailAdversarialView");
  if (advRoot && typeof MutationObserver === "function") new MutationObserver(decorateAdverse).observe(advRoot, { childList: true, subtree: true });
  const tlRoot = $("ailTimeline");
  if (tlRoot && typeof MutationObserver === "function") new MutationObserver(decorateTimeline).observe(tlRoot, { childList: true });
  if (docs && docs.on) docs.on(() => renderFacts());

  renderFacts();
  renderIntake();
  decorateAdverse();
  decorateTimeline();
  applyJurisdiction();

  return {
    getSession: () => JSON.parse(JSON.stringify(session)),
    getFacts: () => facts.slice(),
    getJurisdiction: () => jurisdiction,
    refreshAudit,
    getLastReport: () => lastReport,
    INTERVIEW_STAGES,
  };
}
