/**
 * AIVAULT AI LAWYER — Bot 02（Wave 3）
 * 第三層案件記憶（CASE_MEMORY）儲存層
 *
 * - createInMemoryCaseMemoryStore()：記憶體版，供單元測試。
 * - createLocalPgCaseMemoryStore()：本機 PostgreSQL 版，透過 psql；只允許 Unix socket，
 *   拒絕 Supabase 與任何 TCP 主機。以 SET LOCAL ROLE authenticated + request.jwt.claim.sub 模擬使用者，
 *   讓 003 migration 的 RLS 生效。
 * - 兩種儲存都強制 case_id + user_id 雙重隔離。
 * - 證據三層：DISPLAY_IMAGE → OCR_RESULT → CONFIRMED_EVIDENCE；
 *   OCR_RESULT 升級為 CONFIRMED_EVIDENCE 必須有 confirmed_by_user（= 本人）與 confirmed_at。
 * - 欄位名稱對齊 Bot 01 契約（owner_id = user_id；DebateRound 欄位；CONFIDENTIAL / RESTRICTED / INTERNAL）。
 */

import { spawnSync } from "node:child_process";
import { randomUUID, createHash } from "node:crypto";

export const EVIDENCE_TIERS = Object.freeze(["DISPLAY_IMAGE", "OCR_RESULT", "CONFIRMED_EVIDENCE"]);
export const DEBATE_ROUND_NAMES = Object.freeze({ 1: "正方主張", 2: "反方攻擊", 3: "法院角度審查", 4: "證據重新檢查", 5: "策略修正", 6: "最終整合" });
export const EXECUTION_STATUSES = Object.freeze(["MODEL_AVAILABLE", "MODEL_UNAVAILABLE", "RULE_ONLY", "STRUCTURAL_OFFLINE", "REQUIRES_REVIEW"]);
export const VERIFICATION_STATUSES = Object.freeze(["CONFIRMED", "NOT VERIFIED", "REQUIRES REVIEW", "REJECTED", "PENDING"]);
export const CONFIDENTIALITY_LEVELS = Object.freeze(["CONFIDENTIAL", "RESTRICTED", "INTERNAL"]);

export class CaseMemoryError extends Error {
  constructor(code, message) {
    super(message ?? code);
    this.code = code;
  }
}

const sha = (s) => createHash("sha256").update(String(s ?? ""), "utf8").digest("hex");
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function requireIds(user_id, case_id) {
  if (!user_id || !UUID_RE.test(user_id)) throw new CaseMemoryError("USER_ID_REQUIRED");
  if (case_id !== undefined && (!case_id || !UUID_RE.test(case_id))) throw new CaseMemoryError("CASE_ID_REQUIRED");
}

function checkEvidenceTransition(oldTier, newTier, patch, user_id) {
  if (!EVIDENCE_TIERS.includes(newTier)) throw new CaseMemoryError("INVALID_EVIDENCE_TIER");
  if (newTier === oldTier) return;
  if (newTier === "CONFIRMED_EVIDENCE") {
    if (oldTier !== "OCR_RESULT") throw new CaseMemoryError("EVIDENCE_CONFIRM_REQUIRES_OCR_RESULT");
    if (patch.confirmed_by_user !== user_id || !patch.confirmed_at || Number.isNaN(Date.parse(patch.confirmed_at))) {
      throw new CaseMemoryError("EVIDENCE_CONFIRM_REQUIRES_USER_CONFIRMATION");
    }
  }
}

// ---------------------------------------------------------------------------
// 記憶體版
// ---------------------------------------------------------------------------
function createInMemoryCaseMemoryStoreBase() {
  const cases = new Map();
  const tables = { facts: [], evidence: [], debate: [], audits: [] };

  function ownedCase(user_id, case_id) {
    requireIds(user_id, case_id);
    const c = cases.get(case_id);
    if (!c || c.user_id !== user_id) throw new CaseMemoryError("CASE_NOT_FOUND_OR_FORBIDDEN");
    return c;
  }
  const scoped = (arr, user_id, case_id) => arr.filter((x) => x.user_id === user_id && (case_id === undefined || x.case_id === case_id));
  const withOwner = (row) => ({ ...row, owner_id: row.user_id, layer: "CASE_MEMORY" });

  return {
    kind: "memory",
    async createCase(user_id, { title, case_type = null, jurisdiction = "TW", confidentiality_level = "CONFIDENTIAL" } = {}) {
      requireIds(user_id);
      if (!title) throw new CaseMemoryError("TITLE_REQUIRED");
      const c = withOwner({ id: randomUUID(), user_id, title, case_type, jurisdiction, status: "open", confidentiality_level, created_at: new Date().toISOString() });
      cases.set(c.id, c);
      return c;
    },
    async listCases(user_id) {
      requireIds(user_id);
      return [...cases.values()].filter((c) => c.user_id === user_id);
    },
    async addFact(user_id, case_id, { fact_text, item_type = "narrative", fact_date = null, supersedes_item_id = null, correction_reason = null, comparison_relation = null } = {}) {
      ownedCase(user_id, case_id);
      if (!fact_text) throw new CaseMemoryError("FACT_TEXT_REQUIRED");
      let version_no = 1;
      if (supersedes_item_id) {
        const prev = tables.facts.find((f) => f.id === supersedes_item_id && f.user_id === user_id && f.case_id === case_id);
        if (!prev) throw new CaseMemoryError("SUPERSEDES_ITEM_NOT_IN_CASE");
        version_no = prev.version_no + 1;
      }
      const row = withOwner({ id: randomUUID(), case_id, user_id, item_type, fact_text, fact_date, version_no, supersedes_item_id, correction_reason, comparison_relation, confidentiality_level: "CONFIDENTIAL", content_sha256: sha(fact_text), created_at: new Date().toISOString() });
      tables.facts.push(row);
      return row;
    },
    async listFacts(user_id, case_id) {
      ownedCase(user_id, case_id);
      return scoped(tables.facts, user_id, case_id);
    },
    async updateFact(user_id, case_id, fact_id, patch) {
      ownedCase(user_id, case_id);
      const f = tables.facts.find((x) => x.id === fact_id && x.user_id === user_id && x.case_id === case_id);
      if (!f) throw new CaseMemoryError("NOT_FOUND_OR_FORBIDDEN");
      // 不覆蓋內容：內容修正請用 addFact + supersedes_item_id
      if (patch.fact_text !== undefined) throw new CaseMemoryError("FACT_CONTENT_APPEND_ONLY");
      if (patch.source_note !== undefined) f.source_note = patch.source_note;
      return f;
    },
    async deleteFact(user_id, case_id, fact_id) {
      ownedCase(user_id, case_id);
      const i = tables.facts.findIndex((x) => x.id === fact_id && x.user_id === user_id && x.case_id === case_id);
      if (i < 0) throw new CaseMemoryError("NOT_FOUND_OR_FORBIDDEN");
      return tables.facts.splice(i, 1)[0];
    },
    async addEvidence(user_id, case_id, { evidence_tier = "DISPLAY_IMAGE", file_name = null, ocr_text = null } = {}) {
      ownedCase(user_id, case_id);
      if (!EVIDENCE_TIERS.includes(evidence_tier)) throw new CaseMemoryError("INVALID_EVIDENCE_TIER");
      if (evidence_tier === "CONFIRMED_EVIDENCE") throw new CaseMemoryError("EVIDENCE_CONFIRM_REQUIRES_OCR_RESULT");
      const row = withOwner({ id: randomUUID(), case_id, user_id, evidence_tier, file_name, ocr_text, confirmed_by_user: null, confirmed_at: null, tier_history: [], created_at: new Date().toISOString() });
      tables.evidence.push(row);
      return row;
    },
    async transitionEvidence(user_id, case_id, evidence_id, newTier, confirmation = {}) {
      ownedCase(user_id, case_id);
      const e = tables.evidence.find((x) => x.id === evidence_id && x.user_id === user_id && x.case_id === case_id);
      if (!e) throw new CaseMemoryError("NOT_FOUND_OR_FORBIDDEN");
      checkEvidenceTransition(e.evidence_tier, newTier, confirmation, user_id);
      if (newTier !== e.evidence_tier) {
        e.tier_history.push({ from: e.evidence_tier, to: newTier, at: new Date().toISOString(), confirmed_by_user: newTier === "CONFIRMED_EVIDENCE" ? confirmation.confirmed_by_user : null });
        e.evidence_tier = newTier;
        e.confirmed_by_user = newTier === "CONFIRMED_EVIDENCE" ? confirmation.confirmed_by_user : null;
        e.confirmed_at = newTier === "CONFIRMED_EVIDENCE" ? confirmation.confirmed_at : null;
      }
      return e;
    },
    async listEvidence(user_id, case_id) {
      ownedCase(user_id, case_id);
      return scoped(tables.evidence, user_id, case_id);
    },
    async addDebateRound(user_id, case_id, { debate_id, round, input = {}, output = {}, citations = [], revision_reason = null, execution_status = "STRUCTURAL_OFFLINE" } = {}) {
      ownedCase(user_id, case_id);
      if (!Number.isInteger(round) || round < 1 || round > 6) throw new CaseMemoryError("ROUND_OUT_OF_RANGE");
      if (!EXECUTION_STATUSES.includes(execution_status)) throw new CaseMemoryError("INVALID_EXECUTION_STATUS");
      if (round === 5 && !(revision_reason && String(revision_reason).trim())) throw new CaseMemoryError("ROUND5_REVISION_REASON_REQUIRED");
      const did = debate_id ?? randomUUID();
      if (tables.debate.some((d) => d.debate_id === did && d.round === round)) throw new CaseMemoryError("ROUND_ALREADY_RECORDED");
      const row = withOwner({ id: randomUUID(), case_id, user_id, debate_id: did, round, name: DEBATE_ROUND_NAMES[round], input, output, citations, revision_reason, execution_status, created_at: new Date().toISOString() });
      tables.debate.push(row);
      return row;
    },
    async listDebateRounds(user_id, case_id) {
      ownedCase(user_id, case_id);
      return scoped(tables.debate, user_id, case_id).sort((a, b) => a.round - b.round);
    },
    async addCitationAudit(user_id, case_id, { citation_text, as_of_date = null, record_id = null, version_label = null, source_url = null, content_sha256 = null, verification_status, reason_code = null, checked_by = "rule" } = {}) {
      ownedCase(user_id, case_id);
      if (!citation_text) throw new CaseMemoryError("CITATION_TEXT_REQUIRED");
      if (!VERIFICATION_STATUSES.includes(verification_status)) throw new CaseMemoryError("INVALID_VERIFICATION_STATUS");
      const row = withOwner({ id: randomUUID(), case_id, user_id, citation_text, as_of_date, record_id, version_label, source_url, content_sha256, verification_status, reason_code, checked_by, created_at: new Date().toISOString() });
      tables.audits.push(row);
      return row;
    },
    async listCitationAudits(user_id, case_id) {
      ownedCase(user_id, case_id);
      return scoped(tables.audits, user_id, case_id);
    },
    // Wave 9：只刪除本人單一案件的記憶體資料（由 case-privacy-lifecycle 呼叫）
    async __deleteOwnedCaseRows(user_id, case_id, { include_snapshots_rows = null } = {}) {
      ownedCase(user_id, case_id);
      const counts = {};
      for (const k of ["facts", "evidence", "debate", "audits"]) {
        const before = tables[k].length;
        tables[k] = tables[k].filter((x) => !(x.user_id === user_id && x.case_id === case_id));
        counts[k] = before - tables[k].length;
      }
      cases.delete(case_id);
      counts.cases = 1;
      return counts;
    },
  };
}

// ---------------------------------------------------------------------------
// 本機 PostgreSQL 版
// ---------------------------------------------------------------------------
export function assertLocalPgTarget(env = process.env) {
  const host = env.PGHOST ?? "";
  const url = env.DATABASE_URL ?? env.PG_URL ?? "";
  if (url) {
    let u;
    try { u = new URL(url); } catch { throw new CaseMemoryError("REFUSED_NON_LOCAL_DB"); }
    if (!["localhost", "127.0.0.1", "::1", ""].includes(u.hostname) || /supabase/i.test(u.hostname)) throw new CaseMemoryError("REFUSED_NON_LOCAL_DB", "只允許本機資料庫：" + u.hostname);
  }
  if (!host.startsWith("/")) throw new CaseMemoryError("REFUSED_NON_LOCAL_DB", "PGHOST 必須是本機 Unix socket 目錄");
  if (env.PGHOSTADDR) throw new CaseMemoryError("REFUSED_NON_LOCAL_DB");
  return { host, database: env.PGDATABASE ?? "postgres" };
}

const lit = (v) => {
  if (v === null || v === undefined) return "null";
  if (typeof v === "number") return String(v);
  if (typeof v === "boolean") return v ? "true" : "false";
  if (typeof v === "object") return "'" + JSON.stringify(v).replace(/'/g, "''") + "'::jsonb";
  return "'" + String(v).replace(/'/g, "''") + "'";
};

function createLocalPgCaseMemoryStoreBase(env = process.env) {
  const target = assertLocalPgTarget(env);

  /** 以 authenticated 角色與指定使用者身分執行；回傳最後一個查詢的 JSON */
  function runAs(user_id, sql) {
    requireIds(user_id);
    const script = [
      "begin;",
      "set local role authenticated;",
      "select set_config('request.jwt.claim.sub', " + lit(user_id) + ", true);",
      sql,
      "commit;",
    ].join("\n");
    const res = spawnSync("psql", ["-X", "-q", "-v", "ON_ERROR_STOP=1", "-d", target.database, "-At"], { input: script, encoding: "utf8", env: { ...env, PGHOST: target.host } });
    if (res.status !== 0) {
      const msg = (res.stderr || "").trim();
      const code = /row-level security/.test(msg) ? "RLS_DENIED"
        : /AI_LAWYER_EVIDENCE_CONFIRM_REQUIRES_USER_CONFIRMATION/.test(msg) ? "EVIDENCE_CONFIRM_REQUIRES_USER_CONFIRMATION"
        : /AI_LAWYER_EVIDENCE_CONFIRM_REQUIRES_OCR_RESULT/.test(msg) ? "EVIDENCE_CONFIRM_REQUIRES_OCR_RESULT"
        : /foreign key/.test(msg) ? "CASE_NOT_FOUND_OR_FORBIDDEN"
        : "DB_ERROR";
      throw new CaseMemoryError(code, msg);
    }
    const lines = res.stdout.split("\n").filter((l) => l.trim() !== "");
    const last = lines[lines.length - 1];
    try { return last ? JSON.parse(last) : null; } catch { return last; }
  }
  // psql 會把 json_agg 輸出中的換行保留；壓成單行後再解析，避免多列結果只取到最後一行
  const jsonRows = (q) => "select replace(coalesce(json_agg(t), '[]'::json)::text, chr(10), ' ') from (" + q + ") t;";
  const jsonOne = (q) => "with t as (" + q.replace(/;\s*$/, "") + ") select replace(row_to_json(t)::text, chr(10), ' ') from t;";

  return {
    kind: "local_pg",
    runAs,
    async createCase(user_id, { title, case_type = null, jurisdiction = "TW" } = {}) {
      return runAs(user_id, jsonOne("insert into public.ai_lawyer_cases (user_id, title, case_type, jurisdiction) values (" + lit(user_id) + ", " + lit(title) + ", " + lit(case_type) + ", " + lit(jurisdiction) + ") returning *"));
    },
    async listCases(user_id) {
      return runAs(user_id, jsonRows("select * from public.ai_lawyer_cases order by created_at"));
    },
    async addFact(user_id, case_id, { fact_text, item_type = "narrative", supersedes_item_id = null, correction_reason = null } = {}) {
      requireIds(user_id, case_id);
      return runAs(user_id, jsonOne("insert into public.ai_lawyer_case_facts (case_id, user_id, item_type, fact_text, supersedes_item_id, correction_reason, content_sha256) values (" + lit(case_id) + ", " + lit(user_id) + ", " + lit(item_type) + ", " + lit(fact_text) + ", " + lit(supersedes_item_id) + ", " + lit(correction_reason) + ", " + lit(sha(fact_text)) + ") returning *"));
    },
    async listFacts(user_id, case_id) {
      requireIds(user_id, case_id);
      return runAs(user_id, jsonRows("select * from public.ai_lawyer_case_facts where case_id = " + lit(case_id) + " order by created_at"));
    },
    async addEvidence(user_id, case_id, { evidence_tier = "DISPLAY_IMAGE", file_name = null, ocr_text = null } = {}) {
      requireIds(user_id, case_id);
      return runAs(user_id, jsonOne("insert into public.ai_lawyer_case_evidence (case_id, user_id, evidence_tier, file_name, ocr_text) values (" + lit(case_id) + ", " + lit(user_id) + ", " + lit(evidence_tier) + ", " + lit(file_name) + ", " + lit(ocr_text) + ") returning *"));
    },
    async transitionEvidence(user_id, case_id, evidence_id, newTier, confirmation = {}) {
      requireIds(user_id, case_id);
      return runAs(user_id, jsonOne("update public.ai_lawyer_case_evidence set evidence_tier = " + lit(newTier) + ", confirmed_by_user = " + lit(confirmation.confirmed_by_user ?? null) + ", confirmed_at = " + lit(confirmation.confirmed_at ?? null) + " where id = " + lit(evidence_id) + " and case_id = " + lit(case_id) + " returning *"));
    },
    async listEvidence(user_id, case_id) {
      requireIds(user_id, case_id);
      return runAs(user_id, jsonRows("select * from public.ai_lawyer_case_evidence where case_id = " + lit(case_id) + " order by created_at"));
    },
    async addDebateRound(user_id, case_id, { debate_id, round, input = {}, output = {}, citations = [], revision_reason = null, execution_status = "STRUCTURAL_OFFLINE" } = {}) {
      requireIds(user_id, case_id);
      return runAs(user_id, jsonOne("insert into public.ai_lawyer_case_debate_rounds (case_id, user_id, debate_id, round, name, input, output, citations, revision_reason, execution_status) values (" + lit(case_id) + ", " + lit(user_id) + ", " + lit(debate_id ?? randomUUID()) + ", " + lit(round) + ", " + lit(DEBATE_ROUND_NAMES[round] ?? "") + ", " + lit(input) + ", " + lit(output) + ", " + lit(citations) + ", " + lit(revision_reason) + ", " + lit(execution_status) + ") returning *"));
    },
    async listDebateRounds(user_id, case_id) {
      requireIds(user_id, case_id);
      return runAs(user_id, jsonRows("select * from public.ai_lawyer_case_debate_rounds where case_id = " + lit(case_id) + " order by round"));
    },
    async addCitationAudit(user_id, case_id, a = {}) {
      requireIds(user_id, case_id);
      return runAs(user_id, jsonOne("insert into public.ai_lawyer_case_citation_audits (case_id, user_id, citation_text, as_of_date, record_id, version_label, source_url, content_sha256, verification_status, reason_code) values (" + lit(case_id) + ", " + lit(user_id) + ", " + lit(a.citation_text) + ", " + lit(a.as_of_date ?? null) + ", " + lit(a.record_id ?? null) + ", " + lit(a.version_label ?? null) + ", " + lit(a.source_url ?? null) + ", " + lit(a.content_sha256 ?? null) + ", " + lit(a.verification_status) + ", " + lit(a.reason_code ?? null) + ") returning *"));
    },
    async listCitationAudits(user_id, case_id) {
      requireIds(user_id, case_id);
      return runAs(user_id, jsonRows("select * from public.ai_lawyer_case_citation_audits where case_id = " + lit(case_id) + " order by created_at"));
    },
  };
}

// ---------------------------------------------------------------------------
// Wave 5：不可變推理稽核快照（對齊 Bot 03 reasoning-audit-log.mjs 的 snapshot_sha256）
// ---------------------------------------------------------------------------
export const REASONING_SNAPSHOT_VERSION = "reasoning-audit-snapshot-v1";

/** 與 Bot 03 canonicalJson 相同：物件鍵排序、陣列順序保留、undefined 物件屬性略過、陣列中的 undefined 轉 null */
export function canonicalJson(value) {
  if (value === null || typeof value !== "object") return JSON.stringify(value === undefined ? null : value);
  if (Array.isArray(value)) return "[" + value.map((v) => canonicalJson(v === undefined ? null : v)).join(",") + "]";
  const keys = Object.keys(value).filter((k) => value[k] !== undefined).sort();
  return "{" + keys.map((k) => JSON.stringify(k) + ":" + canonicalJson(value[k])).join(",") + "}";
}

/** 計算快照內容（去掉 snapshot_sha256）的標準 SHA-256 */
export function computeSnapshotSha256(snapshot_payload) {
  if (!snapshot_payload || typeof snapshot_payload !== "object" || Array.isArray(snapshot_payload)) throw new CaseMemoryError("SNAPSHOT_PAYLOAD_REQUIRED");
  const { snapshot_sha256, ...payload } = snapshot_payload;
  return createHash("sha256").update(canonicalJson(payload), "utf8").digest("hex");
}

/** 驗證儲存的快照是否被竄改。snapshot 可為 Bot 03 快照本身，或資料列 { snapshot_payload, snapshot_sha256 } */
export function verifyReasoningAuditSnapshot(snapshot) {
  if (!snapshot || typeof snapshot !== "object" || Array.isArray(snapshot)) {
    return { valid: false, expected_sha256: null, actual_sha256: null, reason: "SNAPSHOT_NOT_OBJECT" };
  }
  const isRow = snapshot.snapshot_payload && typeof snapshot.snapshot_payload === "object" && !Array.isArray(snapshot.snapshot_payload);
  const body = isRow ? snapshot.snapshot_payload : snapshot;
  const expected = typeof snapshot.snapshot_sha256 === "string" ? snapshot.snapshot_sha256 : (typeof body.snapshot_sha256 === "string" ? body.snapshot_sha256 : null);
  const { snapshot_sha256, ...payload } = body;
  const actual = createHash("sha256").update(canonicalJson(payload), "utf8").digest("hex");
  if (!expected) return { valid: false, expected_sha256: null, actual_sha256: actual, reason: "MISSING_SNAPSHOT_SHA256" };
  if (payload.snapshot_version !== REASONING_SNAPSHOT_VERSION) return { valid: false, expected_sha256: expected, actual_sha256: actual, reason: "UNSUPPORTED_SNAPSHOT_VERSION" };
  return expected === actual
    ? { valid: true, expected_sha256: expected, actual_sha256: actual, reason: null }
    : { valid: false, expected_sha256: expected, actual_sha256: actual, reason: "SHA256_MISMATCH_TAMPERED" };
}

function prepareSnapshotAppend({ snapshot_payload, snapshot_sha256 } = {}) {
  if (!snapshot_payload || typeof snapshot_payload !== "object" || Array.isArray(snapshot_payload)) throw new CaseMemoryError("SNAPSHOT_PAYLOAD_REQUIRED");
  const { snapshot_sha256: embedded, ...payload } = snapshot_payload;
  if (payload.snapshot_version !== REASONING_SNAPSHOT_VERSION) throw new CaseMemoryError("UNSUPPORTED_SNAPSHOT_VERSION");
  const actual = createHash("sha256").update(canonicalJson(payload), "utf8").digest("hex");
  const claimed = snapshot_sha256 ?? embedded ?? null;
  if (typeof claimed !== "string" || !/^[0-9a-f]{64}$/.test(claimed)) throw new CaseMemoryError("SNAPSHOT_SHA256_REQUIRED");
  if (claimed !== actual) throw new CaseMemoryError("SNAPSHOT_HASH_MISMATCH");
  if (embedded !== undefined && embedded !== claimed) throw new CaseMemoryError("SNAPSHOT_HASH_MISMATCH");
  return { payload: JSON.parse(JSON.stringify(payload)), sha: actual };
}

const auditJsonRows = (q) => "select replace(coalesce(json_agg(t), '[]'::json)::text, chr(10), ' ') from (" + q + ") t;";
const auditJsonOne = (q) => "with t as (" + q.replace(/;\s*$/, "") + ") select replace(row_to_json(t)::text, chr(10), ' ') from t;";

function attachReasoningAuditSnapshots(store) {
  let memoryAuditRowsRef = null;
  if (store.kind === "memory") {
    const rows = [];
    memoryAuditRowsRef = rows;
    store.appendReasoningAuditSnapshot = async (a = {}) => {
      const { case_id, user_id } = a;
      requireIds(user_id, case_id);
      const mine = await store.listCases(user_id);
      if (!mine.some((c) => c.id === case_id)) throw new CaseMemoryError("CASE_NOT_FOUND_OR_FORBIDDEN");
      const p = prepareSnapshotAppend(a);
      if (rows.some((r) => r.case_id === case_id && r.user_id === user_id && r.snapshot_sha256 === p.sha)) throw new CaseMemoryError("DUPLICATE_AUDIT_SNAPSHOT");
      return Object.freeze(rows[rows.push(Object.freeze({
        id: randomUUID(), case_id, user_id, owner_id: user_id,
        snapshot_version: p.payload.snapshot_version, snapshot_payload: Object.freeze(p.payload), snapshot_sha256: p.sha,
        snapshot_case_id: p.payload.case_id ?? null, jurisdiction: p.payload.jurisdiction ?? null,
        execution_status: p.payload.execution_status ?? null,
        verification_status: VERIFICATION_STATUSES.includes(p.payload.verification_status) ? p.payload.verification_status : "NOT VERIFIED",
        pii_masked: p.payload.pii_masked ?? null, generated_at: p.payload.generated_at ?? null, created_at: new Date().toISOString(),
      })) - 1]);
    };
    store.listReasoningAuditSnapshots = async (user_id, case_id) => {
      requireIds(user_id, case_id);
      const mine = await store.listCases(user_id);
      if (!mine.some((c) => c.id === case_id)) throw new CaseMemoryError("CASE_NOT_FOUND_OR_FORBIDDEN");
      return rows.filter((r) => r.user_id === user_id && r.case_id === case_id);
    };
  } else {
    store.appendReasoningAuditSnapshot = async (a = {}) => {
      const { case_id, user_id } = a;
      requireIds(user_id, case_id);
      const p = prepareSnapshotAppend(a);
      const vs = VERIFICATION_STATUSES.includes(p.payload.verification_status) ? p.payload.verification_status : "NOT VERIFIED";
      try {
        const row = store.runAs(user_id, auditJsonOne(
          "insert into public.ai_lawyer_reasoning_audit_snapshots (case_id, user_id, snapshot_version, snapshot_payload, snapshot_sha256, snapshot_case_id, jurisdiction, execution_status, verification_status, pii_masked, generated_at) values (" +
          [lit(case_id), lit(user_id), lit(p.payload.snapshot_version), lit(p.payload), lit(p.sha), lit(p.payload.case_id ?? null), lit(p.payload.jurisdiction ?? null), lit(p.payload.execution_status ?? null), lit(vs)].join(", ") +
          ", " + (typeof p.payload.pii_masked === "boolean" ? p.payload.pii_masked : "null") + ", " + lit(p.payload.generated_at ?? null) + ") returning *"));
        if (!row || typeof row !== "object") throw new CaseMemoryError("CASE_NOT_FOUND_OR_FORBIDDEN");
        return row;
      } catch (e) {
        if (/duplicate key/.test(e.message ?? "")) throw new CaseMemoryError("DUPLICATE_AUDIT_SNAPSHOT");
        if (e.code === "RLS_DENIED" || /foreign key/.test(e.message ?? "")) throw new CaseMemoryError("CASE_NOT_FOUND_OR_FORBIDDEN", e.message);
        throw e;
      }
    };
    store.listReasoningAuditSnapshots = async (user_id, case_id) => {
      requireIds(user_id, case_id);
      return store.runAs(user_id, auditJsonRows("select * from public.ai_lawyer_reasoning_audit_snapshots where case_id = " + lit(case_id) + " order by created_at"));
    };
  }
  if (store.kind === "memory") {
    store.__memoryAuditRows = memoryAuditRowsRef;
  }
  store.updateReasoningAuditSnapshot = async () => { throw new CaseMemoryError("IMMUTABLE_AUDIT_SNAPSHOT"); };
  store.deleteReasoningAuditSnapshot = async () => { throw new CaseMemoryError("IMMUTABLE_AUDIT_SNAPSHOT"); };
  store.verifyReasoningAuditSnapshot = async (snapshot) => verifyReasoningAuditSnapshot(snapshot);
  return store;
}

// ---------------------------------------------------------------------------
// Wave 7：限定單一 (user_id, case_id) 的案件記憶搜尋
// ---------------------------------------------------------------------------
const SEARCH_KINDS = Object.freeze(["fact", "evidence", "debate_round", "citation_audit", "reasoning_audit_snapshot"]);
const cmNorm = (s) => String(s ?? "").normalize("NFKC").replace(/\s+/g, "").toLowerCase();

function requireSearchIds(user_id, case_id) {
  if (!user_id || !UUID_RE.test(user_id)) throw new CaseMemoryError("USER_ID_REQUIRED");
  if (!case_id || !UUID_RE.test(case_id)) throw new CaseMemoryError("CASE_ID_REQUIRED");
}

function searchTerms(query) {
  if (query && typeof query === "object" && !Array.isArray(query)) {
    const kw = query.keywords ?? query.query ?? query.text ?? "";
    return { terms: [].concat(Array.isArray(kw) ? kw : String(kw).split(/\s+/)).map(cmNorm).filter(Boolean), kinds: Array.isArray(query.kinds) ? query.kinds : null, evidence_tier: query.evidence_tier ?? null };
  }
  return { terms: [].concat(Array.isArray(query) ? query : String(query ?? "").split(/\s+/)).map(cmNorm).filter(Boolean), kinds: null, evidence_tier: null };
}

function searchableText(kind, row) {
  switch (kind) {
    case "fact": return [row.fact_text, row.item_type, row.source_note].filter(Boolean).join(" ");
    case "evidence": return [row.file_name, row.ocr_text].filter(Boolean).join(" ");
    case "debate_round": return [row.name, JSON.stringify(row.input ?? {}), JSON.stringify(row.output ?? {}), JSON.stringify(row.citations ?? []), row.revision_reason].filter(Boolean).join(" ");
    case "citation_audit": return [row.citation_text, row.version_label, row.reason_code, row.verification_status].filter(Boolean).join(" ");
    default: return [JSON.stringify(row.snapshot_payload ?? {}), row.snapshot_sha256].filter(Boolean).join(" ");
  }
}

function attachCaseMemorySearch(store) {
  store.searchCaseMemory = async (user_id, case_id, query = "") => {
    requireSearchIds(user_id, case_id);
    const { terms, kinds, evidence_tier } = searchTerms(query);
    // 先確認案件屬於本人；不屬於本人或不存在 → 不洩漏任何資料
    const mine = await store.listCases(user_id);
    const owned = (mine ?? []).some((c) => c.id === case_id && (c.user_id ?? c.owner_id) === user_id);
    const emptyResult = (reason) => ({ user_id, case_id, query, total: 0, results: [], items: [], counts_by_kind: Object.fromEntries(SEARCH_KINDS.map((k) => [k, 0])), reason, scope: "(user_id, case_id)" });
    if (!owned) return emptyResult("CASE_NOT_FOUND_OR_FORBIDDEN");

    let buckets;
    if (store.kind === "memory") {
      buckets = {
        fact: await store.listFacts(user_id, case_id),
        evidence: await store.listEvidence(user_id, case_id),
        debate_round: await store.listDebateRounds(user_id, case_id),
        citation_audit: await store.listCitationAudits(user_id, case_id),
        reasoning_audit_snapshot: await store.listReasoningAuditSnapshots(user_id, case_id),
      };
    } else {
      // 以 authenticated 角色執行，RLS 生效；SQL 另外明確限定 user_id 與 case_id
      const scope = " where user_id = " + lit(user_id) + " and case_id = " + lit(case_id);
      const q = (t) => "select * from public." + t + scope + " order by created_at";
      buckets = {
        fact: store.runAs(user_id, auditJsonRows(q("ai_lawyer_case_facts"))),
        evidence: store.runAs(user_id, auditJsonRows(q("ai_lawyer_case_evidence"))),
        debate_round: store.runAs(user_id, auditJsonRows(q("ai_lawyer_case_debate_rounds"))),
        citation_audit: store.runAs(user_id, auditJsonRows(q("ai_lawyer_case_citation_audits"))),
        reasoning_audit_snapshot: store.runAs(user_id, auditJsonRows(q("ai_lawyer_reasoning_audit_snapshots"))),
      };
    }
    const results = [];
    const counts = Object.fromEntries(SEARCH_KINDS.map((k) => [k, 0]));
    for (const kind of SEARCH_KINDS) {
      if (kinds && !kinds.includes(kind)) continue;
      for (const row of buckets[kind] ?? []) {
        // 防禦性再過濾：任何不屬於此 (user_id, case_id) 的列一律丟棄
        if (row.case_id !== case_id || (row.user_id ?? row.owner_id) !== user_id) continue;
        if (kind === "evidence" && evidence_tier && row.evidence_tier !== evidence_tier) continue;
        const text = cmNorm(searchableText(kind, row));
        if (!terms.every((t) => text.includes(t))) continue;
        const item = { kind, id: row.id, case_id: row.case_id, user_id: row.user_id ?? row.owner_id, row };
        if (kind === "evidence") {
          item.evidence_tier = row.evidence_tier;
          item.unconfirmed_ocr = row.evidence_tier === "OCR_RESULT";
          item.tier_note = row.evidence_tier === "OCR_RESULT" ? "OCR 結果尚未經使用者確認，不可視為已確認證據" : row.evidence_tier === "DISPLAY_IMAGE" ? "僅為顯示影像，尚未辨識或確認" : "使用者已確認之證據";
        }
        if (kind === "reasoning_audit_snapshot") item.snapshot_sha256 = row.snapshot_sha256;
        results.push(item);
        counts[kind] += 1;
      }
    }
    return { user_id, case_id, query, total: results.length, results, items: results, counts_by_kind: counts, reason: results.length ? null : "NO_MATCH", scope: "(user_id, case_id)" };
  };
  return store;
}

export function createInMemoryCaseMemoryStore() { return attachCaseMemorySearch(attachReasoningAuditSnapshots(createInMemoryCaseMemoryStoreBase())); }
export function createLocalPgCaseMemoryStore(env = process.env) { return attachCaseMemorySearch(attachReasoningAuditSnapshots(createLocalPgCaseMemoryStoreBase(env))); }
