/**
 * AIVAULT AI LAWYER — Bot 02（Wave 9）
 * 案件記憶隱私生命週期：完整案件匯出與案件串聯刪除。
 *
 * - 支援記憶體 store 與本機 PostgreSQL 17.12 store（以 authenticated 角色 + request.jwt.claim.sub 執行，RLS 生效，不繞過 RLS）。
 * - 一律限定 (user_id, case_id)。跨使用者或不存在的案件一律回 CASE_NOT_FOUND_OR_FORBIDDEN（HTTP 403），不透露該 case_id 是否屬於他人。
 * - 匯出附 provenance-manifest-v1（重用 provenance-manifest.mjs，manifest_sha256 具確定性）。
 * - 刪除需要 confirm_case_id === case_id；只影響本人單一案件，不碰其他案件或任何公開法律資料表。
 * - 已知限制：004 的 ai_lawyer_reasoning_audit_snapshots 為不可變（BEFORE DELETE 觸發器）且外鍵 ON DELETE RESTRICT。
 *   案件若有推理稽核快照，資料庫會拒絕刪除；本模組如實回報 CASE_DELETE_BLOCKED_BY_IMMUTABLE_AUDIT_SNAPSHOTS，不刪除任何資料列，也不停用觸發器或 RLS。
 */

import { spawnSync } from "node:child_process";
import { buildProvenanceManifest, verifyProvenanceManifest } from "../provenance/provenance-manifest.mjs";
import { assertLocalPgTarget } from "./case-memory-store.mjs";

export class CasePrivacyError extends Error {
  constructor(code, http_status = 400, details = {}) {
    super(code);
    this.code = code;
    this.http_status = http_status;
    this.details = details;
  }
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CHILD_TABLES = Object.freeze([
  ["facts", "ai_lawyer_case_facts"],
  ["evidence", "ai_lawyer_case_evidence"],
  ["debate_rounds", "ai_lawyer_case_debate_rounds"],
  ["citation_audits", "ai_lawyer_case_citation_audits"],
  ["reasoning_audit_snapshots", "ai_lawyer_reasoning_audit_snapshots"],
]);

function checkIds(user_id, case_id) {
  if (!user_id || !UUID_RE.test(user_id)) throw new CasePrivacyError("USER_ID_REQUIRED", 401);
  if (!case_id || !UUID_RE.test(case_id)) throw new CasePrivacyError("CASE_ID_REQUIRED", 400);
}

const lit = (v) => (v === null || v === undefined ? "null" : "'" + String(v).replace(/'/g, "''") + "'");

/** 本機 PG：以 authenticated + 呼叫者 sub 執行；只允許 Unix socket。 */
function pgRunner(env) {
  const target = assertLocalPgTarget(env);
  return function runAs(user_id, sql) {
    const script = ["begin;", "set local role authenticated;", "select set_config('request.jwt.claim.sub', " + lit(user_id) + ", true);", sql, "commit;"].join("\n");
    const res = spawnSync("psql", ["-X", "-q", "-v", "ON_ERROR_STOP=1", "-d", target.database, "-At"], { input: script, encoding: "utf8", env: { ...env, PGHOST: target.host, DATABASE_URL: "" } });
    if (res.status !== 0) {
      const e = new Error((res.stderr || "").trim());
      e.db_error = true;
      throw e;
    }
    const lines = res.stdout.split("\n").filter((l) => l.trim() !== "");
    const last = lines[lines.length - 1];
    try { return last ? JSON.parse(last) : null; } catch { return last; }
  };
}
const jsonRows = (q) => "select replace(coalesce(json_agg(t), '[]'::json)::text, chr(10), ' ') from (" + q + ") t;";

async function loadCase(store, user_id, case_id, runAs) {
  if (store.kind === "memory") {
    const mine = await store.listCases(user_id);
    const c = (mine ?? []).find((x) => x.id === case_id && x.user_id === user_id);
    if (!c) return null;
    return {
      case: c,
      facts: await store.listFacts(user_id, case_id),
      evidence: await store.listEvidence(user_id, case_id),
      debate_rounds: await store.listDebateRounds(user_id, case_id),
      citation_audits: await store.listCitationAudits(user_id, case_id),
      reasoning_audit_snapshots: await store.listReasoningAuditSnapshots(user_id, case_id),
    };
  }
  const scope = " where user_id = " + lit(user_id) + " and case_id = " + lit(case_id) + " order by created_at";
  const cases = runAs(user_id, jsonRows("select * from public.ai_lawyer_cases where id = " + lit(case_id) + " and user_id = " + lit(user_id)));
  if (!Array.isArray(cases) || !cases.length) return null;
  const out = { case: cases[0] };
  for (const [key, table] of CHILD_TABLES) out[key] = runAs(user_id, jsonRows("select * from public." + table + scope)) ?? [];
  return out;
}

function timeline(data) {
  const rows = [];
  for (const f of data.facts ?? []) rows.push({ kind: "fact", id: f.id, at: f.fact_date ?? f.created_at ?? null, version_no: f.version_no ?? null, supersedes_item_id: f.supersedes_item_id ?? null, correction_reason: f.correction_reason ?? null });
  for (const e of data.evidence ?? []) rows.push({ kind: "evidence", id: e.id, at: e.created_at ?? null, evidence_tier: e.evidence_tier });
  for (const d of data.debate_rounds ?? []) rows.push({ kind: "debate_round", id: d.id, at: d.created_at ?? null, round: d.round });
  for (const a of data.citation_audits ?? []) rows.push({ kind: "citation_audit", id: a.id, at: a.created_at ?? null });
  for (const s of data.reasoning_audit_snapshots ?? []) rows.push({ kind: "reasoning_audit_snapshot", id: s.id, at: s.created_at ?? null, snapshot_sha256: s.snapshot_sha256 });
  return rows.sort((x, y) => String(x.at ?? "").localeCompare(String(y.at ?? "")) || String(x.id).localeCompare(String(y.id)));
}

/**
 * @param {object} options
 *  - store：createInMemoryCaseMemoryStore() 或 createLocalPgCaseMemoryStore(env)
 *  - env：本機 PG 連線設定（PG store 必填）
 */
export function createCasePrivacyLifecycle({ store, env = null } = {}) {
  if (!store || !["memory", "local_pg"].includes(store.kind)) throw new CasePrivacyError("STORE_REQUIRED");
  const runAs = store.kind === "local_pg" ? pgRunner(env ?? {}) : null;

  return {
    kind: store.kind,

    /** 完整案件匯出，限定 (user_id, case_id) */
    async exportCaseRecord({ user_id, case_id, generated_at = null, layer1_records = [], layer2_records = [] } = {}) {
      checkIds(user_id, case_id);
      const data = await loadCase(store, user_id, case_id, runAs);
      if (!data) throw new CasePrivacyError("CASE_NOT_FOUND_OR_FORBIDDEN", 403);
      const inScope = (r) => r && r.case_id === case_id && (r.user_id ?? r.owner_id) === user_id;
      for (const [key] of CHILD_TABLES) data[key] = (data[key] ?? []).filter(inScope);
      const manifest = buildProvenanceManifest({
        case_id,
        user_id,
        generated_at,
        layer1_records,
        layer2_records,
        layer3_evidence: data.evidence,
        layer3_audit_snapshots: data.reasoning_audit_snapshots,
      });
      const check = verifyProvenanceManifest(manifest);
      return {
        export_version: "case-export-v1",
        scope: "(user_id, case_id)",
        user_id,
        case_id,
        case: data.case,
        timeline: timeline(data),
        facts: data.facts,
        evidence: data.evidence.map((e) => ({ ...e, unconfirmed_ocr: e.evidence_tier === "OCR_RESULT" })),
        debate_rounds: data.debate_rounds,
        citation_audits: data.citation_audits,
        reasoning_audit_snapshots: data.reasoning_audit_snapshots,
        counts: Object.fromEntries([["facts", data.facts.length], ...CHILD_TABLES.slice(1).map(([k]) => [k, data[k].length])]),
        provenance_manifest: manifest,
        provenance_manifest_valid: check.valid,
      };
    },

    /** 案件串聯刪除：需 confirm_case_id === case_id；只刪本人單一案件 */
    async deleteCaseCascade({ user_id, case_id, confirm_case_id } = {}) {
      checkIds(user_id, case_id);
      if (confirm_case_id !== case_id) throw new CasePrivacyError("CONFIRM_CASE_ID_MISMATCH", 400);
      const data = await loadCase(store, user_id, case_id, runAs);
      if (!data) throw new CasePrivacyError("CASE_NOT_FOUND_OR_FORBIDDEN", 403, { deleted_rows: 0 });
      const snapshots = (data.reasoning_audit_snapshots ?? []).length;

      if (store.kind === "memory") {
        if (snapshots > 0) {
          throw new CasePrivacyError("CASE_DELETE_BLOCKED_BY_IMMUTABLE_AUDIT_SNAPSHOTS", 409, { deleted_rows: 0, reasoning_audit_snapshots: snapshots });
        }
        const counts = await store.__deleteOwnedCaseRows(user_id, case_id);
        return { deleted: true, case_id, user_id, deleted_counts: counts, deleted_rows: Object.values(counts).reduce((a, b) => a + b, 0) };
      }

      if (snapshots > 0) {
        throw new CasePrivacyError("CASE_DELETE_BLOCKED_BY_IMMUTABLE_AUDIT_SNAPSHOTS", 409, { deleted_rows: 0, reasoning_audit_snapshots: snapshots });
      }
      const before = Object.fromEntries(CHILD_TABLES.map(([k]) => [k, (data[k] ?? []).length]));
      try {
        const deleted = runAs(user_id, "with d as (delete from public.ai_lawyer_cases where id = " + lit(case_id) + " and user_id = " + lit(user_id) + " returning id) select replace(coalesce(json_agg(d), '[]'::json)::text, chr(10), chr(32)) from d;");
        if (!Array.isArray(deleted) || deleted.length !== 1) throw new CasePrivacyError("CASE_NOT_FOUND_OR_FORBIDDEN", 403, { deleted_rows: 0 });
      } catch (e) {
        if (e instanceof CasePrivacyError) throw e;
        if (/ai_lawyer_reasoning_audit_snapshots/.test(e.message ?? "")) {
          throw new CasePrivacyError("CASE_DELETE_BLOCKED_BY_IMMUTABLE_AUDIT_SNAPSHOTS", 409, { deleted_rows: 0 });
        }
        throw new CasePrivacyError("CASE_DELETE_FAILED", 500, { deleted_rows: 0, db_message: String(e.message ?? "").split("\n")[0] });
      }
      const counts = { cases: 1, ...before };
      return { deleted: true, case_id, user_id, deleted_counts: counts, deleted_rows: Object.values(counts).reduce((a, b) => a + b, 0) };
    },
  };
}
