/**
 * Wave 4：不可變的推理稽核快照匯出。
 *
 * - createReasoningAuditSnapshot：擷取一次 Master Brain 執行的完整摘要，以排序鍵的標準 JSON
 *   計算 SHA-256（node:crypto，Node.js 與 Deno 皆可用），並深度凍結回傳物件。
 * - options.maskPii === true：計算雜湊前先遞迴遮蔽個資與案號，供 Bot 04 匯出去識別化查證報告；
 *   未遮蔽的快照可供 Bot 02 在案件範圍內封存。
 * - verifyReasoningAuditSnapshot：重新計算雜湊，偵測匯出後的任何竄改。
 * 本模組不連網、不寫入任何儲存。
 */
import { createHash } from "node:crypto";
import { STANDARD_FIELDS_20, checkStandardFields } from "../core/blueprint-contract.mjs";
import { sanitizePublicQuery, partyNamesFromContext } from "../core/knowledge-dispatcher.mjs";

export const SNAPSHOT_VERSION = "reasoning-audit-snapshot-v1";

const list = (v) => (Array.isArray(v) ? v : []);

/** 排序鍵的標準 JSON（陣列順序保留；undefined 物件屬性略過）。 */
export function canonicalJson(value) {
  if (value === null || typeof value !== "object") return JSON.stringify(value === undefined ? null : value);
  if (Array.isArray(value)) return "[" + value.map((v) => canonicalJson(v === undefined ? null : v)).join(",") + "]";
  const keys = Object.keys(value).filter((k) => value[k] !== undefined).sort();
  return "{" + keys.map((k) => JSON.stringify(k) + ":" + canonicalJson(value[k])).join(",") + "}";
}

export function sha256Hex(text) {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

export function deepFreeze(obj) {
  if (obj && typeof obj === "object" && !Object.isFrozen(obj)) {
    Object.freeze(obj);
    for (const v of Object.values(obj)) deepFreeze(v);
  }
  return obj;
}

function clone(v) {
  return v === undefined ? null : JSON.parse(JSON.stringify(v));
}

function maskDeep(value, caseContext, stats) {
  if (typeof value === "string") {
    const s = sanitizePublicQuery(value, caseContext);
    if (s.detected) {
      stats.count += 1;
      for (const t of s.detected_types) stats.types.add(t);
    }
    return s.sanitized;
  }
  if (Array.isArray(value)) return value.map((v) => maskDeep(v, caseContext, stats));
  if (value && typeof value === "object") {
    const out = {};
    for (const [k, v] of Object.entries(value)) out[k] = maskDeep(v, caseContext, stats);
    return out;
  }
  return value;
}

function adverseIds(arr) {
  return [...new Set(list(arr).map((a) => a && a.adverse_id).filter(Boolean))].sort();
}

/**
 * @param {object} masterBrainResult runMasterBrain 的回傳值
 * @param {object} [options] { maskPii?: boolean, caseContext?: object, generatedAt?: string }
 */
export function createReasoningAuditSnapshot(masterBrainResult, options = {}) {
  const m = masterBrainResult && typeof masterBrainResult === "object" ? masterBrainResult : {};
  const engines = list(m.engine_results);
  const debate = m.debate && typeof m.debate === "object" ? m.debate : null;
  const rounds = debate ? list(debate.rounds) : [];
  const dispatch = m.knowledge_dispatch_result && typeof m.knowledge_dispatch_result === "object" ? m.knowledge_dispatch_result : null;

  const firstRoundAdverse = rounds.length ? adverseIds(rounds[0].adverse_facts) : [];
  const finalAdverse = adverseIds(debate ? debate.adverse_facts : m.adverse_facts);
  const masterAdverse = adverseIds(m.adverse_facts);
  const lost = firstRoundAdverse.filter((id) => !finalAdverse.includes(id));
  const perRound = rounds.map((r, i) => {
    const prev = i === 0 ? [] : adverseIds(rounds[i - 1].adverse_facts);
    const cur = adverseIds(r.adverse_facts);
    return { round: r.round, adverse_fact_ids: cur, dropped_from_previous_round: prev.filter((id) => !cur.includes(id)) };
  });

  const citations = list(m.data_citations).map((c) => {
    const rec = {};
    for (const f of STANDARD_FIELDS_20) rec[f] = c && c[f] !== undefined ? c[f] : null;
    if (rec.content_sha256 === null && c && c.sha256) rec.content_sha256 = c.sha256;
    const conf = checkStandardFields({ ...rec });
    return {
      source_id: c ? c.source_id ?? null : null,
      record_id: c ? c.record_id ?? null : null,
      fields_20: rec,
      standard_fields_conformant: conf.conformant,
      missing_fields: conf.missing_fields,
      content_sha256: rec.content_sha256,
      has_content_sha256: typeof rec.content_sha256 === "string" && /^[a-f0-9]{64}$/i.test(rec.content_sha256),
      verification_status: c ? c.verification_status ?? null : null,
      blueprint_verification_status: c ? c.blueprint_verification_status ?? null : null,
    };
  });

  let snapshot = {
    snapshot_version: SNAPSHOT_VERSION,
    case_id: (engines[0] && engines[0].case_id) || m.case_id || (rounds[0] && rounds[0].input && rounds[0].input.case && rounds[0].input.case.case_id) || null,
    jurisdiction: m.jurisdiction || (rounds[0] && rounds[0].input && rounds[0].input.case && rounds[0].input.case.jurisdiction) || (m.jurisdiction_guard && m.jurisdiction_guard.jurisdiction_codes ? m.jurisdiction_guard.jurisdiction_codes.join(",") : null) || "TW",
    ok: m.ok === true,
    execution_status: m.execution_status ?? null,
    verification_status: m.verification_status ?? null,
    ai_reasoning_performed: m.ai_reasoning_performed === true,
    requires_human_review: true,
    jurisdiction_guard: clone(m.jurisdiction_guard || null),
    three_layer_dispatch_summary: dispatch
      ? {
          fixed_knowledge_base: { status: dispatch.fixed_knowledge_base?.status ?? null, record_count: list(dispatch.fixed_knowledge_base?.records).length, provider_called: dispatch.fixed_knowledge_base?.provider_called === true },
          live_web_search: { status: dispatch.live_web_search?.status ?? null, reason: dispatch.live_web_search?.reason ?? null, privacy_action: dispatch.live_web_search?.privacy?.action ?? null, provider_called: dispatch.live_web_search?.provider_called === true },
          case_memory: { status: dispatch.case_memory?.status ?? null, scope_check: dispatch.case_memory?.scope_check ?? null, record_count: list(dispatch.case_memory?.records).length },
          provider_calls: clone(dispatch.provider_calls || null),
          network_calls_by_dispatcher: dispatch.network_calls_by_dispatcher ?? 0,
        }
      : null,
    engines_summary: engines.map((e) => ({
      engine_id: e.engine_id ?? null,
      status: e.status ?? null,
      verification_status: e.verification_status ?? null,
      execution_status: e.execution_status ?? null,
      ai_reasoning_performed: e.ai_reasoning_performed === true,
      error_code: e.error ? e.error.code ?? null : null,
      adverse_fact_ids: adverseIds(e.adverse_facts),
      uncertainty_ids: list(e.uncertainties).map((u) => u && u.uncertainty_id).filter(Boolean),
      output: clone(e.output ?? null),
    })),
    engines_count: engines.length,
    six_round_debate_summary: debate
      ? {
          rounds: rounds.map((r) => ({
            round: r.round,
            name: r.name,
            engines_used: clone(r.engines_used || []),
            input: clone(r.input ?? null),
            output: clone(r.output ?? null),
            data_citations: clone(r.data_citations ?? []),
            revision_reason: r.revision_reason ?? null,
            adverse_fact_ids: adverseIds(r.adverse_facts),
            status: r.status ?? null,
          })),
          round_count: rounds.length,
          final_report: clone(debate.final_report ?? null),
        }
      : null,
    adverse_facts_retention_check: {
      master_adverse_fact_ids: masterAdverse,
      debate_final_adverse_fact_ids: finalAdverse,
      per_round: perRound,
      dropped_adverse_fact_ids: lost,
      all_retained: lost.length === 0 && perRound.every((p) => p.dropped_from_previous_round.length === 0),
    },
    citations_20_fields_and_hashes: citations,
    provenance_summary: m.provenance_summary ? clone(m.provenance_summary) : null,
    provenance_separation_verified: m.provenance_separation_verified === true,
    provenance_counts_by_engine: engines.map((e) => ({ engine_id: e.engine_id ?? null, counts: e.provenance_summary ? clone(e.provenance_summary.counts) : null, separation_verified: e.provenance_summary ? e.provenance_summary.separation_verified === true : false })),
    pii_masked: false,
    pii_masking_summary: null,
    generated_at: typeof options.generatedAt === "string" ? options.generatedAt : null,
  };

  if (options.maskPii === true) {
    const ctx = options.caseContext && typeof options.caseContext === "object" ? options.caseContext : {};
    const stats = { count: 0, types: new Set() };
    snapshot = maskDeep(snapshot, ctx, stats);
    snapshot.pii_masked = true;
    snapshot.pii_masking_summary = { masked_string_count: stats.count, masked_types: [...stats.types].sort(), party_names_supplied: partyNamesFromContext(ctx).length };
  }

  snapshot.snapshot_sha256 = sha256Hex(canonicalJson(snapshot));
  return deepFreeze(snapshot);
}

/** 重新計算雜湊並比對。 */
export function verifyReasoningAuditSnapshot(snapshot) {
  if (!snapshot || typeof snapshot !== "object" || Array.isArray(snapshot)) {
    return { valid: false, expected_sha256: null, actual_sha256: null, reason: "SNAPSHOT_NOT_OBJECT" };
  }
  const expected = typeof snapshot.snapshot_sha256 === "string" ? snapshot.snapshot_sha256 : null;
  const { snapshot_sha256, ...payload } = snapshot;
  const actual = sha256Hex(canonicalJson(payload));
  if (!expected) return { valid: false, expected_sha256: null, actual_sha256: actual, reason: "MISSING_SNAPSHOT_SHA256" };
  if (snapshot.snapshot_version !== SNAPSHOT_VERSION) return { valid: false, expected_sha256: expected, actual_sha256: actual, reason: "UNSUPPORTED_SNAPSHOT_VERSION" };
  return expected === actual
    ? { valid: true, expected_sha256: expected, actual_sha256: actual, reason: null }
    : { valid: false, expected_sha256: expected, actual_sha256: actual, reason: "SHA256_MISMATCH_TAMPERED" };
}
