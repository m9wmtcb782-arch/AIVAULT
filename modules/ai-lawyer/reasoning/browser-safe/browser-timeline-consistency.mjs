/** Wave 18：browser-timeline-consistency.mjs — 由 analysis/timeline-consistency.mjs 逐行複製，只改為引用瀏覽器版期間計算器。 */
/**
 * Wave 9：時間軸一致性與緊急法定期間偵測（純規則、決定性）。
 *
 * - 客戶陳述（CLIENT_STATEMENT）與文件記載（DOCUMENT_RECORD）分開保留來源，再比對。
 * - 偵測：chronological_inversion（時間倒置）、missing_or_invalid_date（日期缺漏或無法解析）、
 *   same_day_factual_contradiction（同日事實矛盾）。
 * - 法定期間只在 jurisdiction === "TW" 時以 tw-statutory-periods.mjs 計算；非 TW 時
 *   tw_period_check_blocked: true，不執行任何臺灣期間公式。
 * - as_of_date 必須由呼叫端提供才計算剩餘天數；本模組不使用 new Date()。
 */
import { calculateStatutoryPeriod, TW_STATUTORY_PERIOD_RULES, isIsoDate } from "./browser-statutory-periods.mjs";
import { checkTwFormulaApplicability } from "../jurisdictions/jurisdiction-registry.mjs";

export const TIMELINE_ISSUE_KINDS = Object.freeze(["chronological_inversion", "missing_or_invalid_date", "same_day_factual_contradiction"]);
export const URGENT_PERIOD_THRESHOLD_DAYS = 30;

const list = (v) => (Array.isArray(v) ? v : []);
const txt = (v) => (typeof v === "string" ? v.trim() : "");

function normalizeDate(v) {
  const s = txt(v);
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
  const d = new Date(iso + "T00:00:00Z");
  if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== iso) return { date: null, status: "invalid" };
  return { date: iso, status: "ok" };
}

function daysBetween(a, b) {
  return Math.round((Date.parse(b + "T00:00:00Z") - Date.parse(a + "T00:00:00Z")) / 86400000);
}

function originOf(item, fallback) {
  const o = txt(item && item.origin_type);
  if (o === "CLIENT_STATEMENT" || o === "DOCUMENT_RECORD") return o;
  const src = txt(item && item.source);
  if (src === "document" || src === "evidence") return "DOCUMENT_RECORD";
  return fallback;
}

/** 蒐集事件，保留來源。 */
export function collectTimelineEvents(input = {}) {
  const c = input && typeof input === "object" ? input : {};
  const events = [];
  const push = (raw, i, prefix, fallbackOrigin, textKey) => {
    if (!raw || typeof raw !== "object") return;
    const id = txt(raw.id) || txt(raw.timeline_id) || prefix + "-" + (i + 1);
    const nd = normalizeDate(raw.date ?? raw.fact_date ?? raw.event_date);
    events.push({
      event_id: prefix + ":" + id,
      source_ref_id: prefix + ":" + id,
      origin_type: originOf(raw, fallbackOrigin),
      statement: txt(raw[textKey]) || txt(raw.statement) || txt(raw.description) || txt(raw.text),
      raw_date: raw.date ?? raw.fact_date ?? raw.event_date ?? null,
      date: nd.date,
      date_status: nd.status,
      sequence_after: list(raw.sequence_after).map((x) => String(x)),
      event_type: txt(raw.event_type) || null,
      occurred: typeof raw.occurred === "boolean" ? raw.occurred : null,
      amount: typeof raw.amount === "number" ? raw.amount : null,
      status: txt(raw.status) || null,
    });
  };
  list(c.facts).forEach((f, i) => push(f, i, "fact", "CLIENT_STATEMENT", "statement"));
  list(c.timeline).forEach((f, i) => push(f, i, "timeline", "CLIENT_STATEMENT", "description"));
  list(c.evidence).forEach((e, i) => { if (e && typeof e === "object" && (e.date || e.fact_date || e.event_date)) push(e, i, "evidence", "DOCUMENT_RECORD", "description"); });
  list(c.document_records).forEach((e, i) => push(e, i, "document", "DOCUMENT_RECORD", "statement"));
  return events;
}

const RESULT_WORDS = /(起訴|送達|付款|支付|給付|結果|判決|終止|解除|通知|還款|交屋)/;
const CAUSE_WORDS = /(簽約|訂約|締約|發生|事故|借款|交付|約定|受傷)/;

function contradicts(a, b) {
  const reasons = [];
  if (a.amount !== null && b.amount !== null && a.amount !== b.amount) reasons.push("金額不同（" + a.amount + " / " + b.amount + "）");
  if (a.occurred !== null && b.occurred !== null && a.occurred !== b.occurred) reasons.push("一方記載發生、另一方記載未發生");
  if (a.status && b.status && a.status !== b.status) reasons.push("狀態不同（" + a.status + " / " + b.status + "）");
  const neg = (s) => /(未|沒有|並未|不曾)/.test(s);
  if (!reasons.length && a.statement && b.statement && neg(a.statement) !== neg(b.statement)) {
    const strip = (s) => s.replace(/(未|沒有|並未|不曾)/g, "").replace(/[\s，,。]/g, "");
    if (strip(a.statement) === strip(b.statement)) reasons.push("一方肯定、一方否定同一事實");
  }
  return reasons;
}

const CATEGORY_PERIOD_RULES = Object.freeze({
  traffic_accident_tort: ["civil_tort_2y_10y"],
  defamation_intimidation: ["criminal_complaint_6m"],
});

/**
 * @param {object} input 案件輸入（可含 facts、timeline、evidence、document_records、key_dates、procedural_deadlines、statutory_periods）
 * @param {object} [options] { jurisdiction, as_of_date, urgent_threshold_days, case_type_id }
 */
export function analyzeTimelineConsistency(input = {}, options = {}) {
  const c = input && typeof input === "object" ? input : {};
  const jurisdiction = txt(options.jurisdiction) || txt(c.jurisdiction) || "TW";
  const events = collectTimelineEvents(c);
  const issues = [];
  const add = (kind, detail) => issues.push({ issue_id: "tl-" + kind + "-" + (issues.filter((x) => x.kind === kind).length + 1), kind, ...detail, origin_type: "AI_INFERENCE", verification_status: "REQUIRES REVIEW", requires_human_review: true });

  for (const e of events) {
    if (e.date_status !== "ok") {
      add("missing_or_invalid_date", { event_ids: [e.event_id], source_origin_types: [e.origin_type], message: e.date_status === "missing" ? "事件「" + e.statement + "」缺少日期。" : "事件「" + e.statement + "」的日期「" + String(e.raw_date) + "」無法解析。" });
    }
  }

  const byId = new Map();
  for (const e of events) { byId.set(e.event_id.split(":").slice(1).join(":"), e); byId.set(e.event_id, e); }
  for (const e of events) {
    if (!e.date) continue;
    for (const ref of e.sequence_after) {
      const prev = byId.get(ref);
      if (prev && prev.date && e.date < prev.date) {
        add("chronological_inversion", { event_ids: [prev.event_id, e.event_id], source_origin_types: [prev.origin_type, e.origin_type], message: "「" + e.statement + "」（" + e.date + "）標示在「" + prev.statement + "」（" + prev.date + "）之後，但日期較早，時間順序倒置。" });
      }
    }
  }
  const dated = events.filter((e) => e.date);
  const causes = dated.filter((e) => CAUSE_WORDS.test(e.statement) && !RESULT_WORDS.test(e.statement));
  const results = dated.filter((e) => RESULT_WORDS.test(e.statement));
  const kd = c.key_dates && typeof c.key_dates === "object" ? c.key_dates : {};
  const kdEvent = normalizeDate(kd.event_date);
  const seenPairs = new Set(issues.filter((x) => x.kind === "chronological_inversion").map((x) => x.event_ids.join("|")));
  for (const key of ["filing_date", "service_date", "payment_date", "judgment_date"]) {
    const nd = normalizeDate(kd[key]);
    if (nd.status === "ok" && kdEvent.status === "ok" && nd.date < kdEvent.date) {
      add("chronological_inversion", { event_ids: ["key_dates.event_date", "key_dates." + key], source_origin_types: [], message: "關鍵日期 " + key + "（" + nd.date + "）早於事件發生日（" + kdEvent.date + "），時間順序可能倒置。" });
    }
  }
  if (causes.length && results.length) {
    const earliestCause = causes.map((e) => e.date).sort()[0];
    for (const r of results) {
      if (r.date < earliestCause) {
        const cause = causes.find((e) => e.date === earliestCause);
        const k = [cause.event_id, r.event_id].join("|");
        if (!seenPairs.has(k)) {
          seenPairs.add(k);
          add("chronological_inversion", { event_ids: [cause.event_id, r.event_id], source_origin_types: [cause.origin_type, r.origin_type], message: "結果類事件「" + r.statement + "」（" + r.date + "）早於原因事件「" + cause.statement + "」（" + cause.date + "），時間順序可能倒置。" });
        }
      }
    }
  }

  for (let i = 0; i < dated.length; i += 1) {
    for (let j = i + 1; j < dated.length; j += 1) {
      const a = dated[i];
      const b = dated[j];
      if (a.date !== b.date) continue;
      const reasons = contradicts(a, b);
      if (reasons.length) {
        add("same_day_factual_contradiction", { event_ids: [a.event_id, b.event_id], date: a.date, source_origin_types: [a.origin_type, b.origin_type], cross_source: a.origin_type !== b.origin_type, message: "同日（" + a.date + "）「" + a.statement + "」（" + a.origin_type + "）與「" + b.statement + "」（" + b.origin_type + "）矛盾：" + reasons.join("；") + "。" });
      }
    }
  }

  // 法定期間
  const asOf = txt(options.as_of_date) || txt(c.as_of_date) || txt(c.knowledge_context && c.knowledge_context.as_of_date) || null;
  const guard = checkTwFormulaApplicability(jurisdiction);
  const urgent = [];
  let periodCheck;
  if (jurisdiction !== "TW" || guard.tw_formula_blocked) {
    periodCheck = { tw_period_check_blocked: true, jurisdiction, cross_border_notice: guard.cross_border_jurisdiction_warning || "非臺灣法域：不套用臺灣法定期間公式，須由該法域專業人員確認。", calculations: [] };
  } else {
    const requests = [];
    for (const p of list(c.statutory_periods)) if (p && typeof p === "object" && txt(p.rule_id)) requests.push({ rule_id: txt(p.rule_id), dates: p.dates && typeof p.dates === "object" ? p.dates : p });
    for (const p of list(c.procedural_deadlines)) if (p && typeof p === "object" && txt(p.rule_id)) requests.push({ rule_id: txt(p.rule_id), dates: p.dates && typeof p.dates === "object" ? p.dates : p });
    if (!requests.length) {
      const typeId = txt(options.case_type_id);
      for (const ruleId of CATEGORY_PERIOD_RULES[typeId] || []) {
        requests.push({ rule_id: ruleId, dates: { knowledge_date: txt(kd.knowledge_date) || null, act_date: txt(kd.event_date) || null } });
      }
    }
    const threshold = typeof options.urgent_threshold_days === "number" ? options.urgent_threshold_days : URGENT_PERIOD_THRESHOLD_DAYS;
    const calculations = requests.filter((r) => TW_STATUTORY_PERIOD_RULES[r.rule_id]).map((r) => calculateStatutoryPeriod(r.rule_id, r.dates, { as_of_date: asOf || undefined, jurisdiction: "TW" }));
    if (asOf && isIsoDate(asOf)) {
      for (const calc of calculations) {
        for (const cp of list(calc.candidate_periods)) {
          if (!cp.candidate_end_date) continue;
          const remaining = daysBetween(asOf, cp.candidate_end_date);
          if (remaining <= threshold) {
            urgent.push({
              warning_id: "urgent-" + (urgent.length + 1),
              rule_id: calc.rule_id,
              label: calc.label,
              period_key: cp.key,
              candidate_end_date: cp.candidate_end_date,
              as_of_date: asOf,
              remaining_days: remaining,
              urgency: remaining < 0 ? "overdue" : "approaching",
              calculation_basis: calc.calculation_basis,
              pending_verification_conditions: calc.pending_verification_conditions,
              message: (remaining < 0 ? "候選期間末日已過 " + Math.abs(remaining) + " 日" : "距候選期間末日剩 " + remaining + " 日") + "（" + calc.label + "，候選末日 " + cp.candidate_end_date + "，基準日 " + asOf + "）。此為規則試算，非正式期限結論，須人工確認起算日與中斷／不完成等事由。",
              execution_status: "RULE_ONLY",
              verification_status: "REQUIRES REVIEW",
              is_final_legal_deadline: false,
            });
          }
        }
      }
    }
    periodCheck = { tw_period_check_blocked: false, jurisdiction: "TW", as_of_date: asOf && isIsoDate(asOf) ? asOf : null, as_of_date_provided: !!(asOf && isIsoDate(asOf)), urgent_threshold_days: threshold, calculations, note: asOf ? null : "未提供 as_of_date，不計算剩餘天數。" };
  }

  const counts = Object.fromEntries(TIMELINE_ISSUE_KINDS.map((k) => [k, issues.filter((x) => x.kind === k).length]));
  return {
    timeline_consistency_version: "timeline-consistency-v1",
    events_by_origin: {
      CLIENT_STATEMENT: events.filter((e) => e.origin_type === "CLIENT_STATEMENT"),
      DOCUMENT_RECORD: events.filter((e) => e.origin_type === "DOCUMENT_RECORD"),
    },
    event_count: events.length,
    issues,
    issue_counts: counts,
    consistent: issues.length === 0,
    period_check: periodCheck,
    urgent_period_warnings: urgent,
    execution_status: "RULE_ONLY",
    verification_status: "REQUIRES REVIEW",
    requires_human_review: true,
    ai_reasoning_performed: false,
  };
}

/** 將時間軸問題與緊急期間警示轉為 adverse_facts（kind 使用規格允許值）。 */
export function timelineIssuesToAdverseFacts(analysis) {
  const out = [];
  const kindMap = { chronological_inversion: "unfavorable_fact", missing_or_invalid_date: "missing_information", same_day_factual_contradiction: "unfavorable_fact" };
  for (const i of list(analysis && analysis.issues)) {
    out.push({ adverse_id: "adv-timeline-" + i.issue_id, kind: kindMap[i.kind] || "unfavorable_fact", description: "時間軸檢查（" + i.kind + "）：" + i.message, basis: "timeline_consistency", related_ids: list(i.event_ids), severity: i.kind === "missing_or_invalid_date" ? "medium" : "high", verification_status: "REQUIRES REVIEW" });
  }
  for (const w of list(analysis && analysis.urgent_period_warnings)) {
    out.push({ adverse_id: "adv-timeline-" + w.warning_id, kind: "procedural_risk", description: "期間風險（" + w.urgency + "）：" + w.message, basis: "timeline_consistency", related_ids: [w.rule_id], severity: "high", verification_status: "REQUIRES REVIEW" });
  }
  return out;
}
