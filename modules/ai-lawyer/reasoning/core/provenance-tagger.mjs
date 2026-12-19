/**
 * Wave 7：三源歸屬標記（驗收標準第 11 項：客戶陳述、文件記載、AI 推論三者分開）。
 *
 * - 每一筆事實、證據摘錄與分析／推論都必須有 origin_type（三個列舉值之一）與非空的 source_ref_id。
 * - 禁止同一筆紀錄混合多種來源，也禁止缺少 origin_type（mixed_origin_blocked: true）。
 * - 硬性規則：CLIENT_STATEMENT 與 AI_INFERENCE 不得自動升級為 CONFIRMED；若被標為 CONFIRMED，
 *   自動降級為 REQUIRES REVIEW，並記錄降級／違規項目。
 * 純函式、不修改輸入、不連網。
 */

export const ORIGIN_TYPES = Object.freeze({
  CLIENT_STATEMENT: "CLIENT_STATEMENT",
  DOCUMENT_RECORD: "DOCUMENT_RECORD",
  AI_INFERENCE: "AI_INFERENCE",
});
export const ORIGIN_TYPE_LIST = Object.freeze(Object.values(ORIGIN_TYPES));
export const ORIGIN_TYPE_LABELS = Object.freeze({
  CLIENT_STATEMENT: "客戶陳述",
  DOCUMENT_RECORD: "文件記載",
  AI_INFERENCE: "規則／模型推論",
});

const NEVER_AUTO_CONFIRMED = new Set(["CLIENT_STATEMENT", "AI_INFERENCE"]);
const list = (v) => (Array.isArray(v) ? v : []);
const txt = (v) => (typeof v === "string" ? v.trim() : typeof v === "number" ? String(v) : "");

function freeze(o) {
  if (o && typeof o === "object" && !Object.isFrozen(o)) { Object.freeze(o); Object.values(o).forEach(freeze); }
  return o;
}
function clone(v) { return v === undefined ? undefined : JSON.parse(JSON.stringify(v)); }

function originsOf(entry) {
  const out = [];
  const push = (v) => { if (Array.isArray(v)) v.forEach(push); else if (typeof v === "string" && v.trim()) out.push(v.trim()); };
  push(entry.origin_type);
  push(entry.origin_types);
  return out;
}

/**
 * 標記單筆紀錄。
 * @returns {{ ok, status, entry, violations, downgrades, mixed_origin_blocked: true }}
 */
export function tagProvenanceEntry(entry = {}, defaults = {}) {
  const e = entry && typeof entry === "object" && !Array.isArray(entry) ? clone(entry) : {};
  const violations = [];
  const downgrades = [];
  const origins = originsOf(e);
  const distinct = [...new Set(origins)];
  let origin = null;
  if (!distinct.length && defaults.origin_type) distinct.push(defaults.origin_type);
  if (!distinct.length) violations.push({ code: "MISSING_ORIGIN_TYPE", message: "缺少 origin_type" });
  else if (distinct.length > 1) violations.push({ code: "MIXED_ORIGIN_TYPES", message: "同一筆紀錄混合多種來源：" + distinct.join("、"), origin_types: distinct });
  else if (!ORIGIN_TYPE_LIST.includes(distinct[0])) violations.push({ code: "UNKNOWN_ORIGIN_TYPE", message: "未知的 origin_type：" + distinct[0] });
  else origin = distinct[0];

  let ref = txt(e.source_ref_id) || txt(defaults.source_ref_id);
  if (!ref) violations.push({ code: "MISSING_SOURCE_REF_ID", message: "缺少可追溯的 source_ref_id" });

  let status = txt(e.verification_status) || "NOT VERIFIED";
  if (origin && NEVER_AUTO_CONFIRMED.has(origin) && status === "CONFIRMED") {
    downgrades.push({
      code: "AUTO_CONFIRM_BLOCKED",
      source_ref_id: ref || null,
      origin_type: origin,
      from: "CONFIRMED",
      to: "REQUIRES REVIEW",
      message: ORIGIN_TYPE_LABELS[origin] + "不得自動升級為 CONFIRMED，已降級為 REQUIRES REVIEW。",
    });
    status = "REQUIRES REVIEW";
  }
  const out = {
    ...e,
    origin_type: origin,
    origin_label: origin ? ORIGIN_TYPE_LABELS[origin] : null,
    source_ref_id: ref || null,
    verification_status: status,
  };
  delete out.origin_types;
  const ok = violations.length === 0;
  return freeze({ ok, status: ok ? "TAGGED" : "REJECTED", entry: out, violations, downgrades, mixed_origin_blocked: true });
}

function casePrefix(c) { return txt(c && c.case_id) || "case"; }

/** 將案件輸入中的事實、主張、證據、對造論點標記三源歸屬。 */
export function tagCaseFactsAndEvidence(caseInput = {}) {
  const c = caseInput && typeof caseInput === "object" ? caseInput : {};
  const p = casePrefix(c);
  const entries = [];
  const violations = [];
  const downgrades = [];
  const add = (raw, origin, ref, kind) => {
    const r = tagProvenanceEntry({ ...(raw && typeof raw === "object" ? { verification_status: raw.verification_status, origin_type: raw.origin_type, origin_types: raw.origin_types } : {}), kind }, { origin_type: origin, source_ref_id: ref });
    entries.push({ ...r.entry, kind });
    violations.push(...r.violations.map((v) => ({ ...v, source_ref_id: ref })));
    downgrades.push(...r.downgrades);
  };
  if (txt(c.case_summary)) add(null, "CLIENT_STATEMENT", p + ":case_summary", "case_summary");
  list(c.facts).forEach((f, i) => {
    const id = txt(f && f.id) || "fact-" + (i + 1);
    const src = txt(f && f.source);
    const origin = src === "document" || src === "evidence" ? "DOCUMENT_RECORD" : "CLIENT_STATEMENT";
    add(f, origin, "fact:" + id, "fact");
  });
  list(c.claims).forEach((f, i) => add(f, "CLIENT_STATEMENT", "claim:" + (txt(f && f.id) || "claim-" + (i + 1)), "claim"));
  list(c.evidence).forEach((f, i) => add(f, "DOCUMENT_RECORD", "evidence:" + (txt(f && f.id) || "evidence-" + (i + 1)), "evidence"));
  list(c.documents).forEach((f, i) => add(f, "DOCUMENT_RECORD", "document:" + (txt(f && f.id) || txt(f && f.document_id) || "document-" + (i + 1)), "document"));
  list(c.opponent_arguments).forEach((f, i) => add(typeof f === "object" ? f : null, "CLIENT_STATEMENT", "opponent_argument:" + (txt(f && f.id) || "opp-" + (i + 1)), "opponent_argument"));
  list(c.legal_sources).forEach((f, i) => add(f, "DOCUMENT_RECORD", "legal_source:" + (txt(f && f.source_id) || "source-" + (i + 1)), "legal_source"));
  return freeze({ entries, violations, downgrades });
}

/** 標記引擎輸出：輸入的客戶陳述與文件記載 + 引擎本身的分析結論（AI_INFERENCE）。 */
export function tagEngineProvenance(engineResult = {}, caseInput = {}) {
  const r = engineResult && typeof engineResult === "object" ? engineResult : {};
  const engineId = txt(r.engine_id) || "engine";
  const base = tagCaseFactsAndEvidence(caseInput);
  const entries = [...base.entries];
  const violations = [...base.violations];
  const downgrades = [...base.downgrades];
  const inf = (ref, kind, status) => {
    const t = tagProvenanceEntry({ kind, verification_status: status }, { origin_type: "AI_INFERENCE", source_ref_id: engineId + ":" + ref });
    entries.push(t.entry);
    violations.push(...t.violations);
    downgrades.push(...t.downgrades);
  };
  if (r.output !== null && r.output !== undefined) inf("output", "engine_output", r.verification_status === "CONFIRMED" ? "CONFIRMED" : undefined);
  list(r.adverse_facts).forEach((a, i) => {
    const id = txt(a && a.adverse_id) || "adverse-" + (i + 1);
    const basis = txt(a && a.basis);
    // 不利事實若直接來自當事人陳述，仍屬客戶陳述；其餘由引擎整理者屬推論。
    const origin = basis === "client_statement" ? "CLIENT_STATEMENT" : "AI_INFERENCE";
    const t = tagProvenanceEntry({ kind: "adverse_fact", verification_status: a && a.verification_status }, { origin_type: origin, source_ref_id: engineId + ":adverse:" + id });
    entries.push(t.entry);
    violations.push(...t.violations);
    downgrades.push(...t.downgrades);
  });
  list(r.uncertainties).forEach((u, i) => inf("uncertainty:" + (txt(u && u.uncertainty_id) || "u-" + (i + 1)), "uncertainty"));
  list(r.reasoning_trace).forEach((s, i) => inf("trace:" + (txt(s && s.step_id) || "step-" + (i + 1)), "reasoning_step"));
  return freeze({ provenance_entries: entries, provenance_summary: summarizeProvenance(entries, { violations, downgrades }) });
}

/** 檢查三源分離：每筆都有合法且唯一的 origin_type 與非空 source_ref_id，且客戶陳述／推論未被標為 CONFIRMED。 */
export function assertProvenanceSeparation(entries = []) {
  const arr = Array.isArray(entries) ? entries : list(entries && entries.provenance_entries);
  const violations = [];
  arr.forEach((e, i) => {
    if (!e || typeof e !== "object") { violations.push({ index: i, code: "INVALID_ENTRY" }); return; }
    const origins = originsOf(e);
    const distinct = [...new Set(origins)];
    if (!distinct.length) violations.push({ index: i, code: "MISSING_ORIGIN_TYPE", source_ref_id: e.source_ref_id ?? null });
    else if (distinct.length > 1) violations.push({ index: i, code: "MIXED_ORIGIN_TYPES", source_ref_id: e.source_ref_id ?? null });
    else if (!ORIGIN_TYPE_LIST.includes(distinct[0])) violations.push({ index: i, code: "UNKNOWN_ORIGIN_TYPE", source_ref_id: e.source_ref_id ?? null });
    if (!txt(e.source_ref_id)) violations.push({ index: i, code: "MISSING_SOURCE_REF_ID" });
    if (distinct.length === 1 && NEVER_AUTO_CONFIRMED.has(distinct[0]) && e.verification_status === "CONFIRMED") {
      violations.push({ index: i, code: "AUTO_CONFIRM_NOT_ALLOWED", source_ref_id: e.source_ref_id ?? null, origin_type: distinct[0] });
    }
  });
  return freeze({ ok: violations.length === 0, separation_verified: violations.length === 0, total: arr.length, violations, mixed_origin_blocked: true });
}

export function summarizeProvenance(entries = [], extra = {}) {
  const arr = list(entries);
  const counts = { CLIENT_STATEMENT: 0, DOCUMENT_RECORD: 0, AI_INFERENCE: 0, untagged: 0 };
  for (const e of arr) {
    if (e && ORIGIN_TYPE_LIST.includes(e.origin_type)) counts[e.origin_type] += 1; else counts.untagged += 1;
  }
  const check = assertProvenanceSeparation(arr);
  return freeze({
    total: arr.length,
    counts,
    origin_types: [...ORIGIN_TYPE_LIST],
    separation_verified: check.separation_verified,
    separation_violations: check.violations.length,
    violations: [...list(extra.violations), ...check.violations],
    downgrades: [...list(extra.downgrades)],
    downgrade_count: list(extra.downgrades).length,
    mixed_origin_blocked: true,
    requires_human_review: true,
  });
}
