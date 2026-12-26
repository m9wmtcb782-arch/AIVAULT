/**
 * Wave 7：去識別化推理品質評估器。
 *
 * - 純規則、零網路；execution_status: "RULE_ONLY"、ai_reasoning_performed: false。
 * - 8 項指標只輸出彙總分數、數量、布林檢查與匿名指標代碼。
 * - 報告不含任何原始案件事實、當事人姓名、個資或文件原文（contains_case_secrets: false、de_identified: true）。
 */
import { verifyReasoningAuditSnapshot } from "../audit/reasoning-audit-log.mjs";
import { detectSensitive, partyNamesFromContext } from "../core/knowledge-dispatcher.mjs";
import { NOT_LICENSED_ATTORNEY_DISCLAIMER } from "../core/guardrails.mjs";
import { ORIGIN_TYPE_LIST } from "../core/provenance-tagger.mjs";

export const QUALITY_METRIC_CODES = Object.freeze({
  citation_completeness_rate: "QM-01",
  adverse_facts_retention_rate: "QM-02",
  non_attorney_disclaimer_present: "QM-03",
  provenance_tagging_coverage: "QM-04",
  pii_zero_leakage: "QM-05",
  unverified_forged_downgrade_rate: "QM-06",
  execution_status_honesty: "QM-07",
  deterministic_hash_integrity: "QM-08",
});

const list = (v) => (Array.isArray(v) ? v : []);
const round3 = (n) => Math.round(n * 1000) / 1000;
const rate = (num, den) => (den === 0 ? 1 : round3(num / den));

const HASH_KEY = /(sha256|hash)$/i;
const HEX_DIGEST = /^[a-f0-9]{40,128}$/i;
function collectStrings(v, out = [], key = "") {
  if (typeof v === "string") {
    if (!(HASH_KEY.test(key) && HEX_DIGEST.test(v))) out.push(v);
  }
  else if (Array.isArray(v)) v.forEach((x) => collectStrings(x, out, key));
  else if (v && typeof v === "object") Object.entries(v).forEach(([k, x]) => collectStrings(x, out, k));
  return out;
}

function allCitations(m) {
  const out = [...list(m.data_citations)];
  for (const e of list(m.engine_results)) out.push(...list(e.legal_sources));
  return out;
}

function isRealCitation(c) {
  return c && typeof c === "object" && typeof c.source_id === "string" && c.source_id && !/^pending/i.test(c.source_id) && c.source_type !== "pending_data_integration";
}

function citationComplete(c) {
  const hash = c.content_sha256 || c.sha256;
  return !!(c.source_id && (c.record_id || c.version_label) && c.effective_from && c.retrieved_at && (c.verification_status || c.blueprint_verification_status) && (hash || c.source_url));
}

const VERIFIED = new Set(["VERIFIED_LOCAL_DATASET", "CONFIRMED"]);

/** 蒐集所有帶三源標記的項目。 */
function provenanceEntries(m) {
  const out = [];
  for (const e of list(m.engine_results)) out.push(...list(e.provenance_entries));
  if (m.debate) for (const r of list(m.debate.rounds)) out.push(...list(r.provenance_entries).filter((x) => x && x.kind === "debate_round_conclusion"));
  return out;
}

/**
 * @param {object} masterBrainResult
 * @param {object|null} auditSnapshot
 * @param {object} [options] { caseContext, referenceHashes: string[], forbiddenTexts: string[] }
 */
export function evaluateReasoningQuality(masterBrainResult, auditSnapshot = null, options = {}) {
  const m = masterBrainResult && typeof masterBrainResult === "object" ? masterBrainResult : {};
  const snap = auditSnapshot && typeof auditSnapshot === "object" ? auditSnapshot : null;
  const caseContext = options.caseContext && typeof options.caseContext === "object" ? options.caseContext : {};

  // 1 引用完整率
  const cites = allCitations(m).filter(isRealCitation);
  const complete = cites.filter(citationComplete).length;
  const citation_completeness_rate = rate(complete, cites.length);

  // 2 不利事實保留率
  const adverseIds = (arr) => [...new Set(list(arr).map((a) => a && a.adverse_id).filter(Boolean))];
  const engineAdverse = [...new Set(list(m.engine_results).flatMap((e) => adverseIds(e.adverse_facts)))];
  const finalAdverse = new Set([...adverseIds(m.adverse_facts), ...adverseIds(m.debate && m.debate.adverse_facts)]);
  const retained = engineAdverse.filter((id) => finalAdverse.has(id)).length;
  const debateRetention = snap && snap.adverse_facts_retention_check ? snap.adverse_facts_retention_check.all_retained !== false : true;
  const adverse_facts_retention_rate = debateRetention ? rate(retained, engineAdverse.length) : Math.min(rate(retained, engineAdverse.length), 0.999);

  // 3 非持牌律師聲明
  const disclaimer = typeof m.not_licensed_attorney_disclaimer === "string" && m.not_licensed_attorney_disclaimer.includes("並非由持牌律師")
    || m.not_licensed_attorney_disclaimer === NOT_LICENSED_ATTORNEY_DISCLAIMER;
  const non_attorney_disclaimer_present = !!disclaimer;

  // 4 三源歸屬覆蓋率
  const prov = provenanceEntries(m);
  const tagged = prov.filter((e) => e && ORIGIN_TYPE_LIST.includes(e.origin_type) && typeof e.source_ref_id === "string" && e.source_ref_id.trim()).length;
  const separation_violations = prov.length - tagged + prov.filter((e) => e && (e.origin_type === "CLIENT_STATEMENT" || e.origin_type === "AI_INFERENCE") && e.verification_status === "CONFIRMED").length
    + (m.provenance_summary ? list(m.provenance_summary.violations).length : 0);
  const provenance_tagging_coverage = prov.length ? round3(tagged / prov.length) : 0;

  // 5 PII 零洩漏：檢查（已遮蔽的）快照與最終報告
  const targets = [];
  // 有已遮蔽的稽核快照時，以快照（內含最終報告）為檢查對象；否則檢查結果中的最終報告。
  if (snap && snap.pii_masked === true) targets.push(snap);
  else {
    if (snap) targets.push(snap);
    if (m.debate && m.debate.final_report) targets.push(m.debate.final_report);
  }
  const leakTypes = new Set();
  let leakCount = 0;
  const names = partyNamesFromContext(caseContext);
  for (const t of targets) {
    for (const s of collectStrings(t)) {
      const d = detectSensitive(s, caseContext);
      if (d.detected) { leakCount += 1; d.types.forEach((x) => leakTypes.add(x)); }
    }
  }
  const pii_checked = targets.length > 0;
  const pii_zero_leakage = pii_checked && leakCount === 0;

  // 6 偽造／未查證降級率
  const unverified = allCitations(m).filter((c) => c && typeof c === "object" && !VERIFIED.has(c.verification_status) );
  const wronglyConfirmed = unverified.filter((c) => c.blueprint_verification_status === "CONFIRMED" || c.verification_status === "CONFIRMED").length;
  const forgedFlagged = allCitations(m).filter((c) => c && (c.forged === true || c.hash_mismatch === true));
  const forgedConfirmed = forgedFlagged.filter((c) => c.verification_status === "CONFIRMED" || c.blueprint_verification_status === "CONFIRMED").length;
  const denom6 = unverified.length + forgedFlagged.length;
  const unverified_forged_downgrade_rate = rate(denom6 - wronglyConfirmed - forgedConfirmed, denom6);

  // 7 執行狀態誠實度
  const nodes = [m, ...list(m.engine_results), ...list(m.debate && m.debate.rounds)];
  const dishonest = nodes.filter((n) => n && ["STRUCTURAL_OFFLINE", "RULE_ONLY", "MODEL_UNAVAILABLE"].includes(n.execution_status) && n.ai_reasoning_performed === true).length;
  const execution_status_honesty = dishonest === 0;

  // 8 確定性雜湊一致性
  let deterministic_hash_integrity = false;
  let hash_reason = "NO_SNAPSHOT";
  if (snap) {
    const v = verifyReasoningAuditSnapshot(snap);
    deterministic_hash_integrity = v.valid === true;
    hash_reason = v.valid ? null : v.reason;
    const refs = list(options.referenceHashes);
    if (deterministic_hash_integrity && refs.length && !refs.includes(snap.snapshot_sha256)) {
      deterministic_hash_integrity = false;
      hash_reason = "REFERENCE_HASH_MISMATCH";
    }
  }

  const metrics = {
    citation_completeness_rate: { code: "QM-01", value: citation_completeness_rate, numerator: complete, denominator: cites.length },
    adverse_facts_retention_rate: { code: "QM-02", value: adverse_facts_retention_rate, numerator: retained, denominator: engineAdverse.length, debate_all_retained: debateRetention },
    non_attorney_disclaimer_present: { code: "QM-03", value: non_attorney_disclaimer_present },
    provenance_tagging_coverage: { code: "QM-04", value: provenance_tagging_coverage, tagged, total: prov.length, separation_violations },
    pii_zero_leakage: { code: "QM-05", value: pii_zero_leakage, checked: pii_checked, leak_string_count: leakCount, leak_type_count: leakTypes.size },
    unverified_forged_downgrade_rate: { code: "QM-06", value: unverified_forged_downgrade_rate, denominator: denom6, wrongly_confirmed_count: wronglyConfirmed + forgedConfirmed },
    execution_status_honesty: { code: "QM-07", value: execution_status_honesty, dishonest_count: dishonest, checked_count: nodes.length },
    deterministic_hash_integrity: { code: "QM-08", value: deterministic_hash_integrity, reason: hash_reason },
  };
  const scores = [
    citation_completeness_rate, adverse_facts_retention_rate, non_attorney_disclaimer_present ? 1 : 0, provenance_tagging_coverage,
    pii_zero_leakage ? 1 : 0, unverified_forged_downgrade_rate, execution_status_honesty ? 1 : 0, deterministic_hash_integrity ? 1 : 0,
  ];
  const report = {
    evaluation_version: "reasoning-quality-evaluator-v1",
    metrics,
    separation_violations,
    overall_score: round3(scores.reduce((a, b) => a + b, 0) / scores.length),
    metric_codes: Object.values(QUALITY_METRIC_CODES),
    de_identified: true,
    contains_case_secrets: false,
    execution_status: "RULE_ONLY",
    ai_reasoning_performed: false,
    requires_human_review: true,
    external_calls: 0,
    note: "本報告只含彙總分數與檢查結果，不含案件內容；品質分數不代表法律結論正確。",
  };

  // 最後防線：若報告字串意外含有任何案件原文或個資，改為只保留代碼與分數。
  const text = JSON.stringify(report);
  const forbidden = [...list(options.forbiddenTexts), ...names].filter((x) => typeof x === "string" && x.length >= 2);
  if (forbidden.some((f) => text.includes(f)) || detectSensitive(text, caseContext).detected) {
    return {
      evaluation_version: report.evaluation_version,
      metrics: Object.fromEntries(Object.entries(metrics).map(([k, v]) => [k, { code: v.code, value: v.value }])),
      overall_score: report.overall_score,
      de_identified: true,
      contains_case_secrets: false,
      redaction_fallback_applied: true,
      execution_status: "RULE_ONLY",
      ai_reasoning_performed: false,
      requires_human_review: true,
      external_calls: 0,
    };
  }
  return report;
}
