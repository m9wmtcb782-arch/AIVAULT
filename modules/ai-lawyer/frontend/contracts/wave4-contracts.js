import { estimateCompulsoryExecutionFee } from "./wave6-contracts.js";
/**
 * AIVAULT AI Lawyer — Wave 4 contracts (Bot 04). Pure logic, no network.
 * - Contract red flags: aligned verbatim to Bot 03 Wave 9
 *   (origin/feat/ai-lawyer-bot03-reasoning 8c038e2f, analysis/contract-redflag-reviewer.mjs).
 * - Timeline consistency / urgent periods: aligned to Bot 03 Wave 9 analysis/timeline-consistency.mjs.
 * - Hearing/mediation drill + Taiwan court fees: aligned to Bot 03 Wave 10
 *   (origin/feat/ai-lawyer-bot03-reasoning ab4eab0b; simulation/hearing-drill-controller.mjs,
 *   rules/tw-court-fee-estimator.mjs). Bot 03 marks its fee schedule as reference pending
 *   Judicial Yuan promulgation; its mediation tiers differ from 民事訴訟法 第 77-20 條 text
 *   (全國法規資料庫, fetched 2026-12-19), which is offered as an alternative schedule.
 */
import { calculateStatutoryPeriod, isIsoDate, checkTwFormulaApplicability } from "./wave3-contracts.js";

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
export { esc as escapeHtml };

export const RULE_BADGES = Object.freeze({ execution_status: "RULE_ONLY", origin_type: "AI_INFERENCE", verification_status: "REQUIRES REVIEW" });
export function ruleBadgesHtml() {
  return '<span class="ail-rule-badge" data-rule-only>RULE_ONLY</span>'
    + '<span class="ail-origin-badge" data-origin="AI_INFERENCE">規則／模型推論</span>'
    + '<span class="ail-vbadge" data-status="REQUIRES REVIEW">REQUIRES REVIEW</span>';
}

/* ---------------- contract red flags (Bot 03 Wave 9) ---------------- */

const rule = (rule_id, label, patterns, risk_level, risk_explanation, revision_direction) =>
  Object.freeze({ rule_id, label, patterns: Object.freeze(patterns.map((p) => new RegExp(p, "g"))), risk_level, risk_explanation, revision_direction });

export const TW_CONTRACT_REDFLAG_RULES = Object.freeze([
  rule("excessive_liquidated_damages", "過高違約金", ["違約金[^。；\\n]{0,20}(每日|每天|按日)[^。；\\n]{0,10}(\\d+(\\.\\d+)?\\s*[%％]|千分之)", "(懲罰性)?違約金[^。；\\n]{0,15}(契約總價|總金額|全部價金|全額)", "違約金[^。；\\n]{0,10}(\\d{2,})\\s*[%％]", "(按日|每日|每天)[^。；\\n]{0,10}違約金[^。；\\n]{0,10}(\\d+(\\.\\d+)?\\s*[%％]|千分之|百分之)", "違約金[^。；\\n]{0,15}千分之\\s*(\\d+|[一二三四五六七八九十]+)"], "high", "違約金以高比例、按日累計或契約總額計算，可能明顯過高而有被酌減或認定不公平的風險。", "改以實際損害為基準設定合理上限，避免按日無限累計或與契約總額掛鉤。"),
  rule("unilateral_exemption", "片面免責", ["(概不負責|概不退費|一概不負責|不負任何責任|免除[^。；\\n]{0,6}一切責任|任何情形[^。；\\n]{0,10}不負)", "(本公司|甲方|出租人|貸與人)[^。；\\n]{0,10}不負(賠償|損害)?責任"], "high", "一方預先免除自己的全部或重大責任，可能使對方失去救濟，對消費者或弱勢一方顯失公平。", "限縮免責範圍，故意或重大過失造成的損害不應事先免除，並保留法定責任。"),
  rule("unfair_non_compete", "不當競業", ["競業禁止[^。；\\n]{0,30}(\\d+\\s*年|全球|全世界|所有地區)", "離職後[^。；\\n]{0,10}(\\d+\\s*年|二年|三年|五年)[^。；\\n]{0,10}不得[^。；\\n]{0,10}(從事|任職)", "競業禁止[^。；\\n]{0,20}(未約定|無)補償"], "medium", "競業禁止的期間、區域或職業範圍過廣，或未提供合理補償，可能對離職者造成過大限制。", "限縮期間、區域與業務範圍，並約定合理補償。"),
  rule("unilateral_arbitrary_termination", "單方任意解約", ["(甲方|本公司|出租人|貸與人)[^。；\\n]{0,10}得?隨時[^。；\\n]{0,10}(終止|解除)[^。；\\n]{0,10}(契約|合約|租約)?[^。；\\n]{0,10}(不需|無須|毋庸)[^。；\\n]{0,6}(理由|通知)", "得隨時終止本契約[^。；\\n]{0,10}(不需|無須)"], "high", "一方可以不附理由、不經通知任意終止契約，使另一方的契約利益欠缺保障。", "約定終止事由、合理預告期間與必要的補償或結算方式。"),
  rule("unfavorable_jurisdiction_clause", "不利合意管轄", ["合意[^。；\\n]{0,6}以[^。；\\n]{0,10}法院為[^。；\\n]{0,6}(第一審)?管轄法院", "由[^。；\\n]{0,10}法院管轄", "專屬[^。；\\n]{0,10}法院管轄"], "medium", "約定由特定法院管轄，可能使一方必須到較遠或不便的法院應訴。", "確認管轄法院對雙方是否公平，必要時改為依法定管轄或約定較中立的法院。"),
  rule("blank_promissory_note_auth", "空白本票授權", ["空白本票", "授權[^。；\\n]{0,10}(填載|填寫|補充填寫)[^。；\\n]{0,10}(本票|金額|到期日)", "(本票)[^。；\\n]{0,10}(金額|到期日)[^。；\\n]{0,6}空白", "授權[^。；\\n]{0,15}填寫[^。；\\n]{0,10}(金額)"], "high", "簽發金額或到期日空白的本票並授權他人填寫，可能導致被填入超出預期的金額。", "避免簽發空白票據；如必須使用，應明確限定授權填寫的範圍與上限並留存紀錄。"),
  rule("missing_essential_terms", "缺日期／簽章／金額", [], "medium", "契約缺少日期、簽章或金額等重要內容，可能影響成立、生效時點或內容確定性的判斷。", "補齊簽約日期、雙方簽章或印章，以及金額與付款條件。"),
  rule("auto_renewal_trap", "自動續約陷阱", ["自動續約", "自動延長", "視為續約", "逾期未[^。；\\n]{0,10}(通知|表示)[^。；\\n]{0,10}(自動|視為)[^。；\\n]{0,6}(續約|延長)"], "medium", "契約到期自動續約，若未清楚約定通知期限與方式，可能使一方在不知情下延長義務。", "明確約定續約通知期限、通知方式，並在到期前提醒。"),
  rule("excessive_nda_pii_clause", "過度保密／個資條款", ["永久保密", "無限期保密", "保密義務[^。；\\n]{0,10}(永久|無限期)", "(概括|一併)同意[^。；\\n]{0,15}(個人資料|個資)[^。；\\n]{0,15}(提供|利用|揭露)[^。；\\n]{0,10}(任何|第三)", "不得[^。；\\n]{0,10}(向|對)[^。；\\n]{0,6}(主管機關|法院)[^。；\\n]{0,6}(申訴|檢舉|提出)"], "medium", "保密期間無限或概括同意提供個人資料，甚至限制向主管機關申訴，可能過度限制一方權利。", "限定保密期間與範圍，個資利用應具體告知目的，並保留依法申訴或作證的權利。"),
  rule("waiver_of_statutory_defenses", "放棄法定抗辯權", ["放棄[^。；\\n]{0,10}(一切|所有)?[^。；\\n]{0,6}(抗辯|先訴抗辯)", "(拋棄|捨棄)[^。；\\n]{0,10}(抗辯權|抗辯)", "不得[^。；\\n]{0,6}(主張|行使)[^。；\\n]{0,6}(任何)?抗辯"], "high", "事先放棄法定抗辯權，可能使一方即使有理由也無法主張。", "刪除概括放棄抗辯的文字，保留依法可以主張的抗辯。"),
]);
export const TW_CONTRACT_REDFLAG_RULE_IDS = Object.freeze(TW_CONTRACT_REDFLAG_RULES.map((r) => r.rule_id));

export const UNCONFIRMED_EVIDENCE_WARNING = "輸入不是經使用者確認的 CONFIRMED_EVIDENCE；OCR 或未確認文字不能當作已查證的契約證據，掃描結果僅供人工核對原文之用。";

const DATE_RE = /(\d{4}[-/.年]\s?\d{1,2}[-/.月]\s?\d{1,2}日?)|(\d{2,3}\s?年\s?\d{1,2}\s?月\s?\d{1,2}\s?日)/;
const SIGN_RE = /(簽名|簽署|簽章|蓋章|用印|印章|立契約書人|甲方簽|乙方簽)/;
const AMOUNT_RE = /((新臺幣|新台幣|NT\$|\$)\s?[\d,]+)|([\d,，]+\s?(元|萬))/;

function excerpt(text, index, len) {
  const start = Math.max(0, index - 15);
  return text.slice(start, Math.min(text.length, index + len + 25)).replace(/\s+/g, " ").trim();
}

/**
 * @param {string} text
 * @param {object} opts { tier: "CONFIRMED_EVIDENCE" | "OCR_RESULT" | "DISPLAY_IMAGE" | null }
 */
export function reviewContractRedFlags(text = "", opts = {}) {
  const t = typeof text === "string" ? text : "";
  const tier = opts.tier || null;
  const confirmed = tier === "CONFIRMED_EVIDENCE";
  const findings = [];
  const base = (r) => ({ rule_id: r.rule_id, label: r.label, risk_level: r.risk_level, risk_explanation: r.risk_explanation, revision_direction: r.revision_direction, ...RULE_BADGES, requires_human_review: true });
  if (t.trim()) {
    for (const r of TW_CONTRACT_REDFLAG_RULES) {
      if (r.rule_id === "missing_essential_terms") {
        const missing = [];
        if (!DATE_RE.test(t)) missing.push("日期");
        if (!SIGN_RE.test(t)) missing.push("簽章");
        if (!AMOUNT_RE.test(t)) missing.push("金額");
        if (missing.length) findings.push({ finding_id: "rf-" + (findings.length + 1), ...base(r), matched_excerpt: null, missing_elements: missing, missing_element_explanation: "未在文字中辨識到：" + missing.join("、") + "。可能是原文確實缺少，也可能是 OCR 未辨識，須人工核對原文。" });
        continue;
      }
      const seen = new Set();
      for (const re of r.patterns) {
        re.lastIndex = 0;
        let m;
        while ((m = re.exec(t)) !== null) {
          if (m[0].length === 0) { re.lastIndex += 1; continue; }
          const key = m.index + ":" + m[0];
          if (seen.has(key)) continue;
          seen.add(key);
          findings.push({ finding_id: "rf-" + (findings.length + 1), ...base(r), matched_excerpt: excerpt(t, m.index, m[0].length), match_index: m.index });
          if (seen.size >= 5) break;
        }
      }
    }
  }
  const byRule = Object.fromEntries(TW_CONTRACT_REDFLAG_RULE_IDS.map((id) => [id, findings.filter((f) => f.rule_id === id).length]));
  return {
    reviewer_version: "contract-redflag-reviewer-v1",
    evidence_confirmed: confirmed,
    input_stage: tier,
    downgraded: !confirmed,
    downgraded_reason: confirmed ? null : UNCONFIRMED_EVIDENCE_WARNING,
    text_length: t.length,
    findings,
    finding_count: findings.length,
    findings_by_rule: byRule,
    triggered_rules: TW_CONTRACT_REDFLAG_RULE_IDS.filter((id) => byRule[id] > 0),
    highest_risk_level: findings.some((f) => f.risk_level === "high") ? "high" : findings.length ? "medium" : "none",
    ...RULE_BADGES,
    requires_human_review: true,
    ai_reasoning_performed: false,
    note: "關鍵詞規則掃描只標示可能的風險條款，不代表條款無效或違法；法律依據待 Bot 02 核驗。",
  };
}

/* ---------------- timeline consistency (Bot 03 Wave 9) ---------------- */

export const TIMELINE_ISSUE_KINDS = Object.freeze(["chronological_inversion", "missing_or_invalid_date", "same_day_factual_contradiction"]);
export const URGENT_PERIOD_THRESHOLD_DAYS = 30;

export function normalizeTimelineDate(v) {
  const s = typeof v === "string" ? v.trim() : "";
  if (!s) return { date: null, status: "missing" };
  let m = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/);
  if (!m) {
    const r = s.match(/^(\d{2,3})\s*年\s*(\d{1,2})\s*月\s*(\d{1,2})\s*日?$/);
    if (r) m = [s, String(Number(r[1]) + 1911), r[2], r[3]];
    const c = s.match(/^(\d{4})\s*年\s*(\d{1,2})\s*月\s*(\d{1,2})\s*日?$/);
    if (c) m = c;
  }
  if (!m) return { date: null, status: "invalid" };
  const iso = m[1] + "-" + String(m[2]).padStart(2, "0") + "-" + String(m[3]).padStart(2, "0");
  if (!isIsoDate(iso)) return { date: null, status: "invalid" };
  return { date: iso, status: "ok" };
}

const daysBetween = (a, b) => Math.round((Date.parse(b + "T00:00:00Z") - Date.parse(a + "T00:00:00Z")) / 86400000);
const RESULT_WORDS = /(起訴|送達|付款|支付|給付|結果|判決|終止|解除|通知|還款|交屋)/;
const CAUSE_WORDS = /(簽約|訂約|締約|發生|事故|借款|交付|約定|受傷)/;

function contradicts(a, b) {
  const reasons = [];
  if (a.amount != null && b.amount != null && a.amount !== b.amount) reasons.push("金額不同（" + a.amount + " / " + b.amount + "）");
  if (typeof a.occurred === "boolean" && typeof b.occurred === "boolean" && a.occurred !== b.occurred) reasons.push("一方記載發生、另一方記載未發生");
  const neg = (s) => /(未|沒有|並未|不曾)/.test(s);
  if (!reasons.length && a.statement && b.statement && neg(a.statement) !== neg(b.statement)) {
    const strip = (s) => s.replace(/(未|沒有|並未|不曾)/g, "").replace(/[\s，,。]/g, "");
    if (strip(a.statement) === strip(b.statement)) reasons.push("一方肯定、一方否定同一事實");
  }
  return reasons;
}

/**
 * @param {Array} timeline workbench timeline events [{id,date,title,status,origin_type}]
 * @param {object} opts { jurisdiction, as_of_date, period: { rule_id, dates } | null }
 */
export function analyzeTimelineAlerts(timeline = [], opts = {}) {
  const jurisdiction = opts.jurisdiction || "TW";
  const events = (timeline || []).map((e, i) => {
    const nd = normalizeTimelineDate(e.date);
    return { event_id: "timeline:" + (e.id || i + 1), order: i, statement: String(e.title || e.description || "").trim(), date: nd.date, date_status: nd.status, raw_date: e.date ?? null, origin_type: e.origin_type || "CLIENT_STATEMENT", sequence_after: Array.isArray(e.sequence_after) ? e.sequence_after.map(String) : [] };
  });
  const issues = [];
  const add = (kind, detail) => issues.push({ issue_id: "tl-" + kind + "-" + (issues.filter((x) => x.kind === kind).length + 1), kind, ...detail, origin_type: "AI_INFERENCE", verification_status: "REQUIRES REVIEW" });
  for (const e of events) {
    if (e.date_status !== "ok") add("missing_or_invalid_date", { event_ids: [e.event_id], message: e.date_status === "missing" ? "事件「" + e.statement + "」缺少日期。" : "事件「" + e.statement + "」的日期「" + String(e.raw_date) + "」無法解析。" });
  }
  const dated = events.filter((e) => e.date);
  const seenPairs = new Set();
  const pushInv = (a, b, msg) => { const k = a.event_id + "|" + b.event_id; if (!seenPairs.has(k)) { seenPairs.add(k); add("chronological_inversion", { event_ids: [a.event_id, b.event_id], message: msg }); } };
  // Explicit sequence (Bot 03 sequence_after)
  const byId = new Map(events.map((e) => [e.event_id.split(":")[1], e]));
  for (const e of dated) for (const ref of e.sequence_after) { const prev = byId.get(ref); if (prev && prev.date && e.date < prev.date) pushInv(prev, e, "「" + e.statement + "」（" + e.date + "）標示在「" + prev.statement + "」（" + prev.date + "）之後，但日期較早，時間順序倒置。"); }
  // Cause/result heuristic (Bot 03)
  const causes = dated.filter((e) => CAUSE_WORDS.test(e.statement) && !RESULT_WORDS.test(e.statement));
  const results = dated.filter((e) => RESULT_WORDS.test(e.statement));
  if (causes.length && results.length) {
    const earliestCause = causes.map((e) => e.date).sort()[0];
    const cause = causes.find((e) => e.date === earliestCause);
    for (const r of results) if (r.date < earliestCause) pushInv(cause, r, "結果類事件「" + r.statement + "」（" + r.date + "）早於原因事件「" + cause.statement + "」（" + cause.date + "），時間順序可能倒置。");
  }
  // Frontend addition: entry order vs date order (the workbench lists events in the order they were entered).
  const inOrder = [...dated].sort((a, b) => a.order - b.order);
  for (let i = 1; i < inOrder.length; i += 1) {
    const prev = inOrder[i - 1], cur = inOrder[i];
    if (cur.date < prev.date) pushInv(prev, cur, "事件「" + cur.statement + "」（" + cur.date + "）排在「" + prev.statement + "」（" + prev.date + "）之後，但日期較早，登錄順序與時間順序不一致。");
  }
  for (let i = 0; i < dated.length; i += 1) {
    for (let j = i + 1; j < dated.length; j += 1) {
      const a = dated[i], b = dated[j];
      if (a.date !== b.date) continue;
      const reasons = contradicts(a, b);
      if (reasons.length) add("same_day_factual_contradiction", { event_ids: [a.event_id, b.event_id], date: a.date, cross_source: a.origin_type !== b.origin_type, message: "同日（" + a.date + "）「" + a.statement + "」（" + a.origin_type + "）與「" + b.statement + "」（" + b.origin_type + "）矛盾：" + reasons.join("；") + "。" });
    }
  }
  const urgent = [];
  let period_check;
  const guard = checkTwFormulaApplicability(jurisdiction);
  if (!guard.tw_formula_allowed) {
    period_check = { tw_period_check_blocked: true, jurisdiction, notice: guard.warning };
  } else {
    const asOf = opts.as_of_date && isIsoDate(opts.as_of_date) ? opts.as_of_date : null;
    const p = opts.period;
    const calc = p && p.rule_id ? calculateStatutoryPeriod(p.rule_id, p.dates || {}, { jurisdiction: "TW" }) : null;
    if (calc && asOf) {
      for (const cp of calc.candidate_periods || []) {
        if (!cp.candidate_end_date) continue;
        const remaining = daysBetween(asOf, cp.candidate_end_date);
        if (remaining <= URGENT_PERIOD_THRESHOLD_DAYS) urgent.push({ warning_id: "urgent-" + (urgent.length + 1), rule_id: calc.rule_id, label: calc.label, candidate_end_date: cp.candidate_end_date, as_of_date: asOf, remaining_days: remaining, urgency: remaining < 0 ? "overdue" : "approaching", message: (remaining < 0 ? "候選期間末日已過 " + Math.abs(remaining) + " 日" : "距候選期間末日剩 " + remaining + " 日") + "（" + calc.label + "，候選末日 " + cp.candidate_end_date + "，基準日 " + asOf + "）。此為規則試算，非正式期限結論，須人工確認起算日與中斷／不完成等事由。", ...RULE_BADGES, is_final_legal_deadline: false });
      }
    }
    period_check = { tw_period_check_blocked: false, jurisdiction: "TW", as_of_date: asOf, calculation: calc, note: !p || !p.rule_id ? "尚未在臺灣法定期間試算卡選擇規則與起算日。" : !calc || !(calc.candidate_periods || []).some((c) => c.candidate_end_date) ? "試算卡尚未提供有效起算日。" : null };
  }
  const counts = Object.fromEntries(TIMELINE_ISSUE_KINDS.map((k) => [k, issues.filter((x) => x.kind === k).length]));
  return { timeline_consistency_version: "timeline-consistency-v1", issues, issue_counts: counts, urgent_period_warnings: urgent, period_check, alert_count: issues.length + urgent.length, ...RULE_BADGES, requires_human_review: true };
}

/* ---------------- hearing / mediation drill (Bot 03 Wave 10) ---------------- */

export const HEARING_DRILL_ROLES = Object.freeze([
  { role: "judge", label: "法官" },
  { role: "prosecutor", label: "檢察官" },
  { role: "mediator", label: "調解委員" },
  { role: "opposing_counsel", label: "對造律師" },
]);
export const DRILL_ROLES = Object.freeze(HEARING_DRILL_ROLES.map((r) => ({ id: r.role, label: r.label })));
export const PERJURY_PROHIBITION_NOTICE =
  "回答演練問題時只能陳述自己真實經歷與有依據的內容；不得作偽證、不得教唆他人偽證，也不得捏造或修改陳述以迎合問題。";
export const PERJURY_WARNING = PERJURY_PROHIBITION_NOTICE;
export const ADMISSION_RISK_WARNING = "注意訴訟上自認風險：對不利於己的事實，未經確認不要輕易承認；也避免過度陳述與問題無關的內容。回答前可先確認問題的意思，不確定的事項可以說「需要查證」或「不記得」。";
export const SIMULATION_NOTICE = "本演練只產生可能被問到的問題與回答風險提醒，用於準備；不代表法官、檢察官、調解委員或對造律師實際會這樣提問，也不預測任何結果。";
const DRILL_MOTIONS = {
  judge: ["聲請傳喚證人", "聲請調閱相關文書或紀錄", "聲請鑑定（如有必要）"],
  prosecutor: ["聲請調查有利的證據", "提出相關文件或影像紀錄", "聲請傳喚證人"],
  mediator: ["整理雙方都同意提出的文件", "確認是否需要第三方資料協助釐清"],
  opposing_counsel: ["針對對造提出的證據聲請調查其真實性", "聲請提出對造持有的相關文件"],
};
const txt = (v) => (typeof v === "string" ? v.trim() : "");
const list = (v) => (Array.isArray(v) ? v : []);

/** Question templates copied from Bot 03 Wave 10 questionsForRole. */
function questionsForRole(role, d) {
  const qs = [];
  const add = (kind, ref, q, focus) => qs.push({ question_id: role + "-q-" + (qs.length + 1), role, source_kind: kind, source_ref: ref, question: q, focus });
  const adverse = list(d.adverse_facts).filter((a) => a && typeof a === "object");
  const contradictions = list(d.evidence_contradictions).filter((c) => c && typeof c === "object");
  const tlIssues = list(d.timeline_issues);
  const urgent = list(d.urgent_period_warnings);
  for (const a of adverse.slice(0, 6)) {
    const desc = txt(a.description) || txt(a.adverse_id);
    const ref = txt(a.adverse_id) || null;
    if (role === "judge") add("adverse_fact", ref, "關於「" + desc + "」，你有什麼具體說明？有哪些證據可以支持你的說明？", "不利事項的說明與舉證");
    if (role === "prosecutor") add("adverse_fact", ref, "「" + desc + "」這件事，你當時實際做了什麼、知道什麼？請依時間順序說明。", "行為經過與主觀認知");
    if (role === "mediator") add("adverse_fact", ref, "對於「" + desc + "」，你認為雙方可以怎麼處理？你能接受的方案範圍是什麼？", "爭點與可協商範圍");
    if (role === "opposing_counsel") add("adverse_fact", ref, "你剛才提到的內容，和「" + desc + "」是否矛盾？請具體回答是或不是，並說明依據。", "不利事項的矛盾追問");
  }
  for (const c of contradictions.slice(0, 4)) {
    const detail = txt(c.detail) || list(c.evidence_ids).join("、");
    const ref = txt(c.contradiction_id) || null;
    if (role === "judge") add("evidence_contradiction", ref, "證據之間有矛盾：「" + detail + "」。你認為應以哪一項為準？理由是什麼？", "矛盾證據的取捨");
    if (role === "prosecutor") add("evidence_contradiction", ref, "證據顯示：「" + detail + "」。哪一份是原始資料？取得過程如何？", "證據來源與真實性");
    if (role === "mediator") add("evidence_contradiction", ref, "雙方對「" + detail + "」的說法不同，是否願意一起核對原始文件？", "釐清事實以利調解");
    if (role === "opposing_counsel") add("evidence_contradiction", ref, "你提出的證據與「" + detail + "」不一致，你如何解釋？", "證據不一致的攻擊");
  }
  for (const i of tlIssues.slice(0, 4)) {
    const msg = txt(i.message);
    const ref = txt(i.issue_id) || null;
    if (role === "judge") add("timeline", ref, "時間軸有疑點：" + msg + " 請說明正確的時間順序。", "時間順序");
    if (role === "prosecutor") add("timeline", ref, "關於時間：" + msg + " 你是依什麼記得或記錄這些日期的？", "日期依據");
    if (role === "mediator") add("timeline", ref, "雙方對時間的說法：" + msg + " 是否可以一起確認日期？", "確認時間");
    if (role === "opposing_counsel") add("timeline", ref, "你的時間陳述有問題：" + msg + " 你如何解釋？", "時間矛盾攻擊");
  }
  for (const w of urgent.slice(0, 2)) {
    const ref = txt(w.rule_id) || null;
    if (role === "judge") add("period", ref, "關於期間：「" + txt(w.label) + "」，你是何時收到相關文件？請提出送達證明。", "期間與送達");
    if (role === "prosecutor") add("period", ref, "你是什麼時候知道這件事的？有什麼資料可以證明知悉時間？", "知悉時間");
    if (role === "mediator") add("period", ref, "時間可能接近期限，你是否希望盡快進入調解程序？", "程序時程");
    if (role === "opposing_counsel") add("period", ref, "你的請求是否已超過期間？請說明起算日。", "期間抗辯");
  }
  if (!qs.length) {
    const generic = {
      judge: "請簡要說明你的請求內容，以及支持請求的主要事實與證據。",
      prosecutor: "請依時間順序說明事情經過。",
      mediator: "你希望透過調解達成什麼結果？",
      opposing_counsel: "你的主張有哪些證據支持？",
    };
    add("general", null, generic[role], "基本說明");
  }
  return qs;
}

/**
 * @param {string} roleId
 * @param {object} materials { adverse_facts, evidence_contradictions, timeline_issues, urgent_period_warnings }
 */
export function getDrill(roleId, materials = {}) {
  const role = DRILL_ROLES.find((r) => r.id === roleId) || DRILL_ROLES[0];
  return {
    role,
    questions: questionsForRole(role.id, materials || {}),
    perjury_warning: PERJURY_PROHIBITION_NOTICE,
    admission_risk_warning: ADMISSION_RISK_WARNING,
    simulation_notice: SIMULATION_NOTICE,
    evidence_investigation_motions: { directions: DRILL_MOTIONS[role.id], decision_by: "是否提出聲請，須由當事人自行決定，或諮詢執業律師後決定。", requires_human_review: true },
    ...RULE_BADGES,
    ai_reasoning_performed: false,
  };
}

/** Record a practice answer locally. Answers are CLIENT_STATEMENT and never CONFIRMED. */
export function recordDrillAnswer(roleId, questionId, answer) {
  const text = String(answer ?? "").trim();
  return { role_id: roleId, question_id: questionId, answer: text, answered: !!text, origin_type: "CLIENT_STATEMENT", verification_status: "NOT VERIFIED", execution_status: "RULE_ONLY" };
}

/* ---------------- Taiwan court fees ---------------- */

/** Assignment-mandated wording shown prominently on the card. */
export const COURT_FEE_DISCLAIMER = "僅供參考，實際金額以司法院最新標準與法院裁定為準";
/** Bot 03 Wave 10 wording. */
/** Bot 03 Wave 14 wording (Wave 10 text kept as legacy). */
export const REFERENCE_ONLY_NOTICE = "實際金額以司法院最新公告及法院裁定為準";
export const LEGACY_REFERENCE_ONLY_NOTICE = "僅供參考，以司法院最新公告標準與法院裁定為準";
export const TW_FEE_PROCEDURES = Object.freeze(["civil_first_instance", "civil_second_third_instance", "payment_order", "provisional_attachment", "mediation"]);
export const FEE_SCHEDULES = Object.freeze({
  bot03_wave10_reference: Object.freeze({
    id: "bot03_wave10_reference",
    label: "Bot 03 Wave 10 舊參考級距（已由 Bot 03 Wave 14 依第 77-20 條校準取代，僅供比對）",
    mediation: Object.freeze([{ up_to: 100000, fee: 1000 }, { up_to: 500000, fee: 2000 }, { up_to: 1000000, fee: 3000 }, { up_to: null, fee: 5000 }]),
    mediation_boundary: "le",
  }),
  statute_77_20: Object.freeze({
    id: "statute_77_20",
    label: "民事訴訟法第 77-20 條級距（Bot 03 Wave 14 校準，預設）",
    // 未滿 10 萬免徵；10 萬以上未滿 100 萬 1,000；100 萬以上未滿 500 萬 2,000；500 萬以上未滿 1,000 萬 3,000；1,000 萬以上 5,000
    mediation: Object.freeze([{ below: 100000, fee: 0 }, { below: 1000000, fee: 1000 }, { below: 5000000, fee: 2000 }, { below: 10000000, fee: 3000 }, { below: null, fee: 5000 }]),
    mediation_boundary: "lt",
  }),
});
export const DEFAULT_FEE_SCHEDULE = "statute_77_20";
export const COURT_FEE_TYPES = Object.freeze([
  { id: "civil_first_property", label: "民事第一審（財產權）", needs_amount: true, basis: "民事訴訟法第 77-13 條" },
  { id: "civil_first_non_property", label: "民事第一審（非財產權）", needs_amount: false, basis: "民事訴訟法第 77-14 條" },
  { id: "appeal_property", label: "第二審／第三審上訴（財產權）", needs_amount: true, basis: "民事訴訟法第 77-16 條" },
  { id: "appeal_non_property", label: "第二審／第三審上訴（非財產權）", needs_amount: false, basis: "民事訴訟法第 77-16 條" },
  { id: "mediation_property", label: "聲請調解（財產權）", needs_amount: true, basis: "民事訴訟法第 77-20 條" },
  { id: "mediation_non_property", label: "聲請調解（非財產權）", needs_amount: false, basis: "民事訴訟法第 77-20 條" },
  { id: "payment_order", label: "聲請發支付命令", needs_amount: false, basis: "民事訴訟法第 77-19 條（Bot 03 Wave 10：500 元）" },
  { id: "provisional_attachment", label: "聲請假扣押／假處分", needs_amount: false, basis: "民事訴訟法第 77-19 條（Bot 03 Wave 10：1,000 元）" },
  { id: "compulsory_execution", label: "民事強制執行（財產權）", needs_amount: true, basis: "強制執行法第 28-2 條" },
  { id: "compulsory_execution_non_monetary", label: "民事強制執行（非財產權）", needs_amount: false, basis: "強制執行法第 28-2 條" },
]);

const FIRST_BRACKETS = [
  { upTo: 100000, per10000: null, flat: 1000, label: "10 萬元以下部分：1,000 元" },
  { upTo: 1000000, per10000: 100, label: "逾 10 萬元至 100 萬元部分：每萬元 100 元" },
  { upTo: 10000000, per10000: 90, label: "逾 100 萬元至 1,000 萬元部分：每萬元 90 元" },
  { upTo: 100000000, per10000: 80, label: "逾 1,000 萬元至 1 億元部分：每萬元 80 元" },
  { upTo: 1000000000, per10000: 70, label: "逾 1 億元至 10 億元部分：每萬元 70 元" },
  { upTo: Infinity, per10000: 60, label: "逾 10 億元部分：每萬元 60 元" },
];

export function firstInstancePropertyFee(amount) {
  const breakdown = [];
  let fee = 0;
  let lower = 0;
  for (const b of FIRST_BRACKETS) {
    if (amount <= lower) break;
    const portion = Math.min(amount, b.upTo) - lower;
    if (b.flat != null) { fee += b.flat; breakdown.push({ bracket: b.label, portion, units_10000: null, fee: b.flat }); }
    else {
      const units = Math.ceil(portion / 10000);
      const f = units * b.per10000;
      fee += f;
      breakdown.push({ bracket: b.label, portion, units_10000: units, fee: f, rounding: portion % 10000 ? "畸零不滿萬元，以萬元計算" : null });
    }
    lower = b.upTo;
  }
  return { fee, breakdown };
}

/** Wave 8: Bot 03 Wave 19 民事訴訟法第 77-13 條 rounding basis (萬元進位). */
export function civilRoundingBasis(amount, breakdown) {
  return {
    statutory_basis: "《民事訴訟法》第 77-13 條",
    rule: "以萬元為計算單位；其畸零之數不滿萬元者，以萬元計算。",
    rounding_unit_twd: 10000,
    rounding_method: "ceil_per_10000_within_each_bracket",
    claim_amount_twd: amount,
    units_by_tier: breakdown.filter((b) => b.units_10000 !== undefined && b.units_10000 !== null).map((b, i) => ({ tier: breakdown.indexOf(b) + 1, portion: b.portion, units_of_10000: b.units_10000 })),
    verbatim_source: "Bot 02 verified-fee-statutes-snapshot.json @ 31506f6b",
  };
}
export const APPEAL_ROUNDING_RULE = "《民事訴訟法》第 77-16 條：依第 77-13 條規定加徵十分之五；沿用第 77-13 條以萬元為單位、畸零不滿萬元以萬元計算之規則。";

export function calculateCourtFee(typeId, amount, opts = {}) {
  const schedule = FEE_SCHEDULES[opts.schedule] || FEE_SCHEDULES[DEFAULT_FEE_SCHEDULE];
  const jurisdiction = opts.jurisdiction || "TW";
  const type = COURT_FEE_TYPES.find((t) => t.id === typeId) || null;
  const base = { fee_type: typeId, label: type ? type.label : null, statute_basis: type ? type.basis : null, execution_status: "RULE_ONLY", verification_status: "REQUIRES REVIEW", disclaimer: COURT_FEE_DISCLAIMER, is_official_assessment: false };
  const guard = checkTwFormulaApplicability(jurisdiction);
  if (!guard.tw_formula_allowed) return { ...base, locked: true, jurisdiction, lock_notice: "非臺灣法域：停用臺灣裁判費試算，" + "須由當地執業律師查證", fee: null, breakdown: [] };
  if (!type) return { ...base, locked: false, calculation_status: "UNKNOWN_FEE_TYPE", fee: null, breakdown: [] };
  const amt = typeof amount === "number" ? amount : Number(String(amount ?? "").replace(/[,，\s]/g, ""));
  const zeroAllowed = type.id === "compulsory_execution" && amt === 0;
  if (type.needs_amount && (!Number.isFinite(amt) || amt < 0 || (amt === 0 && !zeroAllowed))) return { ...base, locked: false, calculation_status: "NOT_COMPUTED_MISSING_AMOUNT", fee: null, breakdown: [] };
  let fee, breakdown;
  if (type.id === "civil_first_non_property") { fee = 3000; breakdown = [{ bracket: "非因財產權而起訴：3,000 元", fee }]; }
  else if (type.id === "appeal_non_property") { fee = 4500; breakdown = [{ bracket: "非財產權第一審 3,000 元 × (1 + 5/10)（上訴加徵十分之五）", fee }]; }
  else if (type.id === "payment_order") { fee = 500; breakdown = [{ bracket: "聲請發支付命令：500 元", fee }]; }
  else if (type.id === "provisional_attachment") { fee = 1000; breakdown = [{ bracket: "聲請假扣押、假處分：1,000 元", fee }]; }
  else if (type.id === "compulsory_execution" || type.id === "compulsory_execution_non_monetary") {
    const ce = estimateCompulsoryExecutionFee(amt, { non_monetary_execution: type.id === "compulsory_execution_non_monetary" });
    if (ce.estimated_fee_twd === null) return { ...base, locked: false, calculation_status: "NOT_COMPUTED_MISSING_AMOUNT", fee: null, breakdown: [] };
    fee = ce.estimated_fee_twd;
    breakdown = ce.breakdown.map((x) => ({ bracket: x.formula, fee: x.subtotal }));
  }
  else if (type.id === "mediation_non_property") { fee = 0; breakdown = [{ bracket: "非因財產權而聲請調解：免徵聲請費", fee }]; }
  else if (type.id === "mediation_property") {
    if (schedule.mediation_boundary === "le") {
      const tier = schedule.mediation.find((t) => t.up_to === null || amt <= t.up_to);
      fee = tier.fee;
      breakdown = [{ bracket: "金額 " + amt + " 落在級距上限 " + (tier.up_to ?? "以上") + "，參考費用 " + tier.fee + " 元", amount: amt, fee }];
    } else {
      const tier = schedule.mediation.find((t) => t.below === null || amt < t.below);
      fee = tier.fee;
      breakdown = [{ bracket: "未滿 10 萬元免徵；10 萬元以上未滿 100 萬元 1,000 元；100 萬元以上未滿 500 萬元 2,000 元；500 萬元以上未滿 1,000 萬元 3,000 元；1,000 萬元以上 5,000 元", amount: amt, fee }];
    }
  } else {
    const first = firstInstancePropertyFee(amt);
    if (type.id === "civil_first_property") { fee = first.fee; breakdown = first.breakdown; }
    else {
      fee = Math.round(first.fee * 1.5);
      breakdown = [...first.breakdown, { bracket: "第一審裁判費 " + first.fee.toLocaleString("en-US") + " 元 × (1 + 5/10)（上訴加徵十分之五）", fee }];
    }
  }
  let rounding_basis;
  if (type.id === "compulsory_execution" || type.id === "compulsory_execution_non_monetary") rounding_basis = estimateCompulsoryExecutionFee(amt, { non_monetary_execution: type.id === "compulsory_execution_non_monetary" }).rounding_basis;
  else if (type.id === "civil_first_property") rounding_basis = civilRoundingBasis(amt, breakdown);
  else if (type.id === "appeal_property") rounding_basis = { ...civilRoundingBasis(amt, breakdown.filter((b) => b.units_10000 !== undefined)), appeal_rule: APPEAL_ROUNDING_RULE };
  return { ...base, locked: false, calculation_status: "COMPUTED_RULE_ONLY", amount: type.needs_amount ? amt : null, fee, breakdown, ...(rounding_basis ? { rounding_basis } : {}), schedule_id: type.id === "mediation_property" ? schedule.id : null, schedule_label: type.id === "mediation_property" ? schedule.label : null, reference_only_notice: REFERENCE_ONLY_NOTICE };
}

/* ---------------- offline preview transport ---------------- */

/**
 * Decide preview transport. Explicit ?transport=multiplexer|direct is always honoured.
 * ?transport=offline, or no transport on a local static preview host or a *.github.io host (Wave 8), => offline (no health probe).
 */
export function resolvePreviewTransport(search = "", hostname = "") {
  const params = new URLSearchParams(search || "");
  const t = (params.get("transport") || "").toLowerCase();
  if (t === "direct") return { transport: "direct", offline: false, reason: "explicit_direct" };
  if (t === "multiplexer") return { transport: "multiplexer", offline: false, reason: "explicit_multiplexer" };
  if (t === "offline") return { transport: "offline", offline: true, reason: "explicit_offline" };
  const h = String(hostname || "").toLowerCase();
  // Wave 8: GitHub Pages (*.github.io) is a static host without /api/legal/*; default to offline rule mode unless ?transport= is explicit.
  if (h.endsWith(".github.io") && !params.get("mux") && !params.get("api")) return { transport: "offline", offline: true, reason: "github_pages_static_default_offline" };
  const local = h === "localhost" || h === "127.0.0.1" || h === "::1" || h === "[::1]" || h === "";
  if (local && !params.get("mux") && !params.get("api")) return { transport: "offline", offline: true, reason: "local_static_preview_no_backend_configured" };
  return { transport: "multiplexer", offline: false, reason: "default_multiplexer" };
}
