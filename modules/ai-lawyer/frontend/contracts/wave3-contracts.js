/**
 * AIVAULT AI Lawyer — Wave 3 contracts (Bot 04).
 * Aligned read-only to Bot 03 (origin/feat/ai-lawyer-bot03-reasoning 68e58c23):
 *  - core/provenance-tagger.mjs  (three-source attribution, acceptance #11)
 *  - interview/intake-interview-machine.mjs (6 intake stages)
 *  - audit/reasoning-audit-log.mjs (canonicalJson, snapshot_sha256, maskPii)
 *  - evaluation/quality-evaluator.mjs (QM-01..QM-08)
 *  - jurisdictions/jurisdiction-registry.mjs, rules/tw-statutory-periods.mjs
 * Pure logic, no network. Browser + Node compatible (Web Crypto).
 */
import { normalizeVerificationStatus, VERIFICATION_STATUSES } from "./legal-contracts.js";

/* ---------------- three-source attribution ---------------- */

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
export const NEVER_AUTO_CONFIRMED_ORIGINS = Object.freeze(["CLIENT_STATEMENT", "AI_INFERENCE"]);
export const ORIGIN_NOTE = "客戶陳述與 AI 規則／模型推論不會自動顯示為 CONFIRMED；只有文件記載且經查證的來源才可能為 CONFIRMED。";

function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

/**
 * Normalize one entry's attribution.
 * - missing origin => origin_type null (untagged), never guessed
 * - CLIENT_STATEMENT / AI_INFERENCE with CONFIRMED => downgraded to REQUIRES REVIEW (Bot 03 AUTO_CONFIRM_BLOCKED)
 */
export function normalizeAttribution(entry = {}, defaults = {}) {
  const e = entry && typeof entry === "object" ? entry : {};
  const rawOrigins = []
    .concat(e.origin_type ?? [], e.origin_types ?? [])
    .flat()
    .map((v) => String(v).trim())
    .filter(Boolean);
  const distinct = [...new Set(rawOrigins)];
  const violations = [];
  let origin = null;
  if (!distinct.length && defaults.origin_type) distinct.push(defaults.origin_type);
  if (!distinct.length) violations.push("MISSING_ORIGIN_TYPE");
  else if (distinct.length > 1) violations.push("MIXED_ORIGIN_TYPES");
  else if (!ORIGIN_TYPE_LIST.includes(distinct[0])) violations.push("UNKNOWN_ORIGIN_TYPE");
  else origin = distinct[0];
  const ref = String(e.source_ref_id || defaults.source_ref_id || "").trim() || null;
  if (!ref) violations.push("MISSING_SOURCE_REF_ID");
  let status = normalizeVerificationStatus(e.verification_status ?? "NOT VERIFIED");
  if (e.verification_status === undefined || e.verification_status === null || e.verification_status === "") status = VERIFICATION_STATUSES.NOT_VERIFIED;
  const downgrades = [];
  if (origin && NEVER_AUTO_CONFIRMED_ORIGINS.includes(origin) && status === VERIFICATION_STATUSES.CONFIRMED) {
    downgrades.push({ code: "AUTO_CONFIRM_BLOCKED", origin_type: origin, from: "CONFIRMED", to: "REQUIRES REVIEW" });
    status = VERIFICATION_STATUSES.REQUIRES_REVIEW;
  }
  return { origin_type: origin, origin_label: origin ? ORIGIN_TYPE_LABELS[origin] : null, source_ref_id: ref, verification_status: status, violations, downgrades };
}

/** Badge HTML for origin + verification status (status already downgraded by normalizeAttribution). */
export function attributionBadgesHtml(entry, defaults = {}) {
  const a = entry && entry.origin_type !== undefined && entry.verification_status !== undefined && entry.downgrades ? entry : normalizeAttribution(entry, defaults);
  const originBadge = a.origin_type
    ? '<span class="ail-origin-badge" data-origin="' + esc(a.origin_type) + '">' + esc(a.origin_label) + "</span>"
    : '<span class="ail-origin-badge" data-origin="UNTAGGED">來源未標記</span>';
  return originBadge + '<span class="ail-vbadge" data-status="' + esc(a.verification_status) + '">' + esc(a.verification_status) + "</span>";
}

/* ---------------- intake stages ---------------- */

export const INTERVIEW_STAGES = Object.freeze([
  "initial_intake",
  "fact_gap_probing",
  "evidence_collection",
  "timeline_verification",
  "adverse_fact_check",
  "ready_for_reasoning",
]);
export const INTERVIEW_STAGE_LABELS = Object.freeze({
  initial_intake: "初步受理",
  fact_gap_probing: "事實缺漏追問",
  evidence_collection: "證據蒐集",
  timeline_verification: "時間軸核對",
  adverse_fact_check: "不利事實確認",
  ready_for_reasoning: "可進入推理",
});
export const MAX_QUESTIONS_PER_TURN = 3;

const q = (id, question, target, extra = {}) => Object.freeze({ question_id: id, question, target, ...extra });
const COMMON_INTAKE = [
  q("in-role", "您在這個案件中的身分是什麼（例如請求的一方、被請求的一方、告訴人或被告）？", "case", { field: "client_role" }),
  q("in-story", "請用自己的話說明事情的經過。", "facts", { favors: "neutral" }),
  q("in-goal", "您希望透過這個案件達成什麼結果？", "case", { field: "goals" }),
];
const CATEGORY_QUESTIONS = {
  civil_contract: {
    fact_gap_probing: [
      q("cc-contract", "雙方是否簽有契約？契約的主要內容（標的、金額、期限）是什麼？", "facts", { favors: "neutral" }),
      q("cc-performance", "雙方各自履行了哪些義務？哪一部分沒有履行或履行不符合約定？", "facts", { favors: "neutral" }),
      q("cc-breach", "對方是在什麼時候、以什麼方式違約的？", "facts", { favors: "client" }),
      q("cc-damage", "因為這件事，您實際受到哪些損失？", "facts", { favors: "client" }),
    ],
    evidence_collection: [
      q("cc-ev-contract", "是否有契約書、報價單或訂單等文件？", "evidence"),
      q("cc-ev-comm", "是否保留雙方的對話紀錄、email 或存證信函？", "evidence"),
      q("cc-ev-payment", "是否有付款、匯款或收據等紀錄？", "evidence"),
    ],
  },
  tort_damages: {
    fact_gap_probing: [
      q("td-act", "造成損害的行為是什麼？是誰做的？", "facts", { favors: "client" }),
      q("td-harm", "您受到哪些人身、財產或其他損害？", "facts", { favors: "client" }),
      q("td-cause", "損害和對方的行為之間有什麼關聯？", "facts", { favors: "client" }),
      q("td-knowledge", "您是什麼時候知道受到損害，以及知道是誰造成的？", "timeline", { date_key: "knowledge_date" }),
    ],
    evidence_collection: [
      q("td-ev-medical", "是否有診斷證明、醫療費用收據或修復估價？", "evidence"),
      q("td-ev-scene", "是否有現場照片、錄影或目擊證人？", "evidence"),
      q("td-ev-report", "是否有報案紀錄、事故鑑定或相關機關的紀錄？", "evidence"),
    ],
  },
  criminal_complaint_defense: {
    fact_gap_probing: [
      q("cr-role", "您是提出告訴的一方，還是被指控的一方？", "case", { field: "client_role_detail" }),
      q("cr-conduct", "被指控或您要告訴的行為具體是什麼？", "facts", { favors: "neutral" }),
      q("cr-knowledge", "如果是告訴乃論的案件，您是什麼時候知道行為人是誰的？", "timeline", { date_key: "knowledge_date" }),
      q("cr-procedure", "目前是否已報案、收到傳票或通知？進度如何？", "facts", { favors: "neutral" }),
    ],
    evidence_collection: [
      q("cr-ev-records", "是否有對話紀錄、貼文截圖或其他紀錄？", "evidence"),
      q("cr-ev-witness", "是否有證人可以說明經過？", "evidence"),
      q("cr-ev-official", "是否有警方、檢察署或法院的文書？", "evidence"),
    ],
  },
  labor_dispute: {
    fact_gap_probing: [
      q("lb-employment", "您的到職日、職稱與每月工資是多少？", "facts", { favors: "neutral" }),
      q("lb-event", "雇主做了什麼（例如解僱、調動、積欠工資）？理由是什麼？", "facts", { favors: "client" }),
      q("lb-notice", "雇主是否有提前通知？通知日期是哪一天？", "timeline", { date_key: "notice_date" }),
      q("lb-claims", "您想請求哪些項目（例如資遣費、預告工資、積欠工資）？", "case", { field: "goals" }),
    ],
    evidence_collection: [
      q("lb-ev-contract", "是否有勞動契約、工作規則或到職資料？", "evidence"),
      q("lb-ev-pay", "是否有薪資單、匯款紀錄或出勤紀錄？", "evidence"),
      q("lb-ev-notice", "是否有解僱通知、對話紀錄或勞資爭議調解紀錄？", "evidence"),
    ],
  },
  family_custody_support: {
    fact_gap_probing: [
      q("fm-children", "未成年子女的人數與年齡？目前主要和誰同住？", "facts", { favors: "neutral" }),
      q("fm-care", "過去主要由誰照顧子女？照顧的情形如何？", "facts", { favors: "neutral" }),
      q("fm-support", "目前扶養費如何分擔？對方是否有支付？", "facts", { favors: "neutral" }),
      q("fm-status", "雙方目前的婚姻或同居狀態如何？是否已有法院程序？", "facts", { favors: "neutral" }),
    ],
    evidence_collection: [
      q("fm-ev-care", "是否有能說明照顧情形的資料（例如就學、就醫紀錄）？", "evidence"),
      q("fm-ev-income", "是否有雙方收入或子女支出的資料？", "evidence"),
      q("fm-ev-comm", "是否有與對方溝通或協議的紀錄？", "evidence"),
    ],
  },
};
export const INTERVIEW_CASE_CATEGORIES = Object.freeze(Object.keys(CATEGORY_QUESTIONS));
export const CASE_CATEGORY_LABELS = Object.freeze({
  civil_contract: "民事契約",
  tort_damages: "侵權損害",
  criminal_complaint_defense: "刑事告訴／辯護",
  labor_dispute: "勞動爭議",
  family_custody_support: "家事監護／扶養",
});
const TIMELINE_QUESTIONS = (category) => [
  q("tl-event-date", "事情發生（或關鍵事件）的日期是哪一天？", "timeline", { date_key: "event_date" }),
  q("tl-sequence", "請依時間先後列出重要事件及日期。", "timeline", { date_key: "sequence" }),
  q("tl-undated", "先前說明的事件中，哪些可以補充確切日期？", "timeline", { date_key: "undated_facts" }),
  ...(category === "criminal_complaint_defense" ? [q("tl-report-date", "報案或收到通知的日期是哪一天？", "timeline", { date_key: "report_date" })] : []),
];
const ADVERSE_QUESTIONS = (category) => [
  q("ad-opponent", "對方對這件事的說法是什麼？對方可能提出哪些對您不利的主張？", "adverse_facts"),
  q("ad-weakness", "您自己是否有做錯、延遲或沒有履行的地方？", "adverse_facts"),
  q("ad-unfavorable-docs", "是否有對您不利的文件、訊息或證人說法？", "adverse_facts"),
  ...(category === "family_custody_support" ? [q("ad-family", "對方是否曾主張您照顧子女有不足之處？", "adverse_facts")] : []),
];

export function normalizeCaseCategory(category) {
  const c = String(category || "").trim().toLowerCase();
  return INTERVIEW_CASE_CATEGORIES.includes(c) ? c : null;
}

export function questionsForStage(stage, category) {
  const cat = category && CATEGORY_QUESTIONS[category] ? category : "civil_contract";
  if (stage === "initial_intake") {
    return category ? COMMON_INTAKE.filter((x) => x.question_id !== "in-story") : [q("in-category", "這個案件主要屬於哪一類（民事契約、侵權損害、刑事告訴／辯護、勞動爭議、家事監護／扶養）？", "case", { field: "case_category" }), ...COMMON_INTAKE];
  }
  if (stage === "fact_gap_probing") return CATEGORY_QUESTIONS[cat].fact_gap_probing;
  if (stage === "evidence_collection") return CATEGORY_QUESTIONS[cat].evidence_collection;
  if (stage === "timeline_verification") return TIMELINE_QUESTIONS(cat);
  if (stage === "adverse_fact_check") return ADVERSE_QUESTIONS(cat);
  return [];
}

function pendingForStage(s) {
  const answered = new Set([...s.answered_question_ids, ...s.skipped_question_ids]);
  return questionsForStage(s.stage, s.case_category).filter((x) => !answered.has(x.question_id));
}
function nextStage(stage) {
  const i = INTERVIEW_STAGES.indexOf(stage);
  return INTERVIEW_STAGES[Math.min(i + 1, INTERVIEW_STAGES.length - 1)];
}
function prepareTurn(session) {
  let s = session;
  let guard = 0;
  while (s.stage !== "ready_for_reasoning" && pendingForStage(s).length === 0 && guard < 10) {
    guard += 1;
    if (s.stage === "adverse_fact_check" && !s.adverse_fact_check_completed) s = { ...s, adverse_fact_check_completed: true };
    const ns = nextStage(s.stage);
    if (ns === "ready_for_reasoning" && !s.adverse_fact_check_completed) { s = { ...s, stage: "adverse_fact_check" }; break; }
    s = { ...s, stage: ns, stage_history: [...s.stage_history, ns] };
  }
  return { ...s, current_questions: pendingForStage(s).slice(0, MAX_QUESTIONS_PER_TURN).map((x) => ({ ...x })) };
}

export function createInterviewSession(init = {}) {
  const category = normalizeCaseCategory(init.case_category);
  return prepareTurn({
    session_version: "intake-interview-v1",
    case_category: category,
    stage: "initial_intake",
    stage_history: ["initial_intake"],
    turn: 0,
    answered_question_ids: [],
    skipped_question_ids: [],
    adverse_fact_check_completed: false,
    current_questions: [],
    facts: [],
    timeline: [],
    evidence_notes: [],
    adverse_facts: [],
    case_fields: {},
    execution_status: "RULE_ONLY",
    ai_reasoning_performed: false,
  });
}

const ISO = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Advance one turn. Answers: [{ question_id, answer, date?, skip? }].
 * Returns { session, synced: { facts, timeline, evidence_notes, adverse_facts } }.
 * Every synced item is attributed CLIENT_STATEMENT with verification_status NOT VERIFIED.
 */
export function advanceInterviewTurn(session, answers = []) {
  const s = JSON.parse(JSON.stringify(session));
  const synced = { facts: [], timeline: [], evidence_notes: [], adverse_facts: [] };
  const all = new Map();
  for (const st of INTERVIEW_STAGES) for (const x of questionsForStage(st, s.case_category)) all.set(x.question_id, x);
  for (const x of questionsForStage("initial_intake", null)) all.set(x.question_id, x);
  const attribution = (ref) => ({ origin_type: "CLIENT_STATEMENT", origin_label: ORIGIN_TYPE_LABELS.CLIENT_STATEMENT, source_ref_id: ref, verification_status: "NOT VERIFIED" });
  for (const a of Array.isArray(answers) ? answers : []) {
    if (!a || typeof a !== "object") continue;
    const qid = String(a.question_id || "").trim();
    const question = all.get(qid);
    if (!question) continue;
    const text = String(a.answer ?? "").trim();
    const date = ISO.test(String(a.date || "").trim()) ? String(a.date).trim() : "";
    if (qid === "in-category" && !s.case_category) {
      const c = normalizeCaseCategory(text) || Object.entries(CASE_CATEGORY_LABELS).find(([, label]) => text.includes(label))?.[0] || null;
      if (c) s.case_category = c;
    }
    if (a.skip === true) {
      if (!s.skipped_question_ids.includes(qid)) s.skipped_question_ids.push(qid);
      continue;
    }
    if (!text && !date) continue;
    if (!s.answered_question_ids.includes(qid)) s.answered_question_ids.push(qid);
    const ref = "interview:" + qid;
    if (question.target === "case") {
      s.case_fields[question.field || "notes"] = text;
      const f = { id: "iv-case-" + qid, statement: (question.field ? question.field + "：" : "") + text, question: question.question, date: date || null, ...attribution(ref) };
      s.facts.push(f); synced.facts.push(f);
      if (date) { const tl = { timeline_id: "iv-tl-" + qid, date, description: text || date, ...attribution(ref) }; s.timeline.push(tl); synced.timeline.push(tl); }
    } else if (question.target === "evidence") {
      const ev = { id: "iv-ev-" + qid, description: text, question: question.question, ...attribution(ref) };
      s.evidence_notes.push(ev); synced.evidence_notes.push(ev);
      const f = { id: "iv-fact-" + qid, statement: "證據說明：" + text, question: question.question, date: date || null, ...attribution(ref) };
      s.facts.push(f); synced.facts.push(f);
      if (date) { const tl = { timeline_id: "iv-tl-" + qid, date, description: text || date, ...attribution(ref) }; s.timeline.push(tl); synced.timeline.push(tl); }
    } else if (question.target === "adverse_facts") {
      const none = /^(沒有|無|否|none|no)[。.!！]?$/i.test(text);
      const adv = { adverse_id: "iv-adv-" + qid, kind: "unfavorable_fact", description: text, basis: "client_statement", none_reported: none, ...attribution(ref) };
      s.adverse_facts.push(adv); synced.adverse_facts.push(adv);
      if (!none) { const f = { id: "iv-fact-" + qid, statement: text, favors: "opponent", disputed: true, question: question.question, date: date || null, ...attribution(ref) }; s.facts.push(f); synced.facts.push(f); }
    } else if (question.target === "timeline") {
      const tl = { timeline_id: "iv-tl-" + qid, date_key: question.date_key || null, date: date || null, description: text || date, ...attribution(ref) };
      s.timeline.push(tl); synced.timeline.push(tl);
    } else {
      const f = { id: "iv-fact-" + qid, statement: text, favors: question.favors || "neutral", question: question.question, date: date || null, ...attribution(ref) };
      s.facts.push(f); synced.facts.push(f);
      if (date) { const tl = { timeline_id: "iv-tl-" + qid, date, description: text, ...attribution(ref) }; s.timeline.push(tl); synced.timeline.push(tl); }
    }
  }
  s.turn += 1;
  return { session: prepareTurn(s), synced };
}

export function stageProgress(session) {
  const idx = INTERVIEW_STAGES.indexOf(session.stage);
  return INTERVIEW_STAGES.map((st, i) => ({
    stage: st,
    label: INTERVIEW_STAGE_LABELS[st],
    state: i < idx ? "done" : i === idx ? "current" : "pending",
  }));
}

/* ---------------- canonical JSON, SHA-256, maskPii ---------------- */

export function canonicalJson(value) {
  if (value === null || typeof value !== "object") return JSON.stringify(value === undefined ? null : value);
  if (Array.isArray(value)) return "[" + value.map((v) => canonicalJson(v === undefined ? null : v)).join(",") + "]";
  const keys = Object.keys(value).filter((k) => value[k] !== undefined).sort();
  return "{" + keys.map((k) => JSON.stringify(k) + ":" + canonicalJson(value[k])).join(",") + "}";
}

export async function sha256Hex(text) {
  const subtle = globalThis.crypto && globalThis.crypto.subtle;
  if (!subtle) throw new Error("此環境不支援 Web Crypto SHA-256");
  const buf = await subtle.digest("SHA-256", new TextEncoder().encode(String(text)));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export const PII_MASKS = Object.freeze({
  national_id: "[遮蔽:身分證字號]",
  phone: "[遮蔽:電話]",
  email: "[遮蔽:電子郵件]",
  address: "[遮蔽:地址]",
  bank_account: "[遮蔽:帳號]",
  party_name: "[遮蔽:當事人姓名]",
  case_number: "[遮蔽:案號]",
});

const DETECTORS = [
  { type: "email", re: /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g },
  { type: "national_id", re: /\b[A-Za-z][12]\d{8}\b/g },
  { type: "case_number", re: /\d{2,3}\s*年度?\s*[\u4e00-\u9fff]{1,6}\s*字\s*第\s*\d+\s*號/g },
  { type: "case_number", re: /\d{2,3}\s*年\s*[\u4e00-\u9fff]{1,4}\s*字\s*第?\s*\d+\s*號/g },
  { type: "phone", re: /\b09\d{2}[-\s]?\d{3}[-\s]?\d{3}\b/g },
  { type: "address", re: /(?:[\u4e00-\u9fff]{1,4}[縣市])?[\u4e00-\u9fff]{1,4}[鄉鎮市區][\u4e00-\u9fff\d]{0,10}(?:路|街|道)(?:[\d一二三四五六七八九十]+段)?(?:\d+巷)?(?:\d+弄)?(?:\d+(?:之\d+)?)號(?:\d+樓)?/g },
  { type: "bank_account", re: /(?:帳號|帳戶|銀行帳號|匯款帳號)\s*[:：]?\s*[\d\-\s]{6,24}\d/g },
  { type: "bank_account", re: /\b\d{3}-\d{3,6}-\d{3,8}(?:-\d{1,6})?\b/g },
  { type: "bank_account", re: /\b\d{10,16}\b/g },
  { type: "phone", re: /(?:\+?886[-\s]?)?\(?0\d{1,2}\)?[-\s]?\d{3,4}[-\s]?\d{3,4}(?:#\d+)?/g },
];

export function partyNamesFromContext(ctx = {}) {
  const names = [];
  for (const k of ["party_names", "client_names", "confidential_terms"]) if (Array.isArray(ctx && ctx[k])) names.push(...ctx[k]);
  if (Array.isArray(ctx && ctx.parties)) for (const p of ctx.parties) names.push(typeof p === "string" ? p : p && p.name);
  return [...new Set(names.filter((n) => typeof n === "string").map((n) => n.trim()).filter((n) => n.length >= 2))];
}

export function detectSensitive(text, ctx = {}) {
  const s = typeof text === "string" ? text : "";
  const types = new Set();
  for (const n of partyNamesFromContext(ctx)) if (s.includes(n)) types.add("party_name");
  for (const d of DETECTORS) { d.re.lastIndex = 0; if (d.re.test(s)) types.add(d.type); }
  return { detected: types.size > 0, types: [...types] };
}

/** Mask PII in a string (Bot 03 sanitizePublicQuery rules and mask tokens). */
export function maskPii(text, ctx = {}) {
  let s = typeof text === "string" ? text : "";
  const before = detectSensitive(s, ctx);
  for (const n of partyNamesFromContext(ctx).sort((a, b) => b.length - a.length)) s = s.split(n).join(PII_MASKS.party_name);
  for (const d of DETECTORS) { d.re.lastIndex = 0; s = s.replace(d.re, PII_MASKS[d.type]); }
  return { masked: s, detected: before.detected, types: before.types };
}

const HASH_KEYS = new Set(["snapshot_sha256", "manifest_sha256", "content_sha256", "computed_snapshot_sha256", "sha256"]);

export function maskPiiDeep(value, ctx = {}, stats = { count: 0, types: new Set() }) {
  if (typeof value === "string") {
    const r = maskPii(value, ctx);
    if (r.detected) { stats.count += 1; r.types.forEach((t) => stats.types.add(t)); }
    return r.masked;
  }
  if (Array.isArray(value)) return value.map((v) => maskPiiDeep(v, ctx, stats));
  if (value && typeof value === "object") {
    const out = {};
    for (const [k, v] of Object.entries(value)) out[k] = HASH_KEYS.has(k) ? v : maskPiiDeep(v, ctx, stats);
    return out;
  }
  return value;
}

/* ---------------- snapshot + provenance manifest ---------------- */

export const SNAPSHOT_VERSION = "reasoning-audit-snapshot-v1";

/** Build a frontend audit snapshot (unhashed). */
export function buildFrontendSnapshot(data = {}, { generatedAt = null } = {}) {
  return {
    snapshot_version: SNAPSHOT_VERSION,
    jurisdiction: data.jurisdiction || "TW",
    execution_status: data.execution_status || "STRUCTURAL_OFFLINE",
    facts: data.facts || [],
    timeline: data.timeline || [],
    evidence: data.evidence || [],
    adverse_facts: data.adverse_facts || [],
    citations: data.citations || [],
    interview: data.interview || null,
    requires_human_review: true,
    pii_masked: false,
    non_attorney_disclaimer: data.non_attorney_disclaimer || null,
    citation_verification_summary: data.citation_verification_summary || null,
    pii_masking_summary: null,
    generated_at: generatedAt,
  };
}

/** provenance_manifest aligned to Bot 02 Wave 6 (origin/feat/ai-lawyer-bot02-data 4af23988, provenance-manifest-v1). */
export const MANIFEST_VERSION = "provenance-manifest-v1";
const LAYER2_TYPES = new Set(["news", "public_news", "live_research", "sentiment", "public_sentiment"]);
const pick = (o, keys) => Object.fromEntries(keys.map((k) => [k, o && o[k] !== undefined ? o[k] : null]));
const byKey = (k) => (a, b) => String(a[k] ?? "").localeCompare(String(b[k] ?? ""));
const isLayer2 = (c) => !!c && (c.layer === "LIVE_RESEARCH" || LAYER2_TYPES.has(String(c.document_type || c.source_type || "").toLowerCase()));

export async function buildProvenanceManifest(input = {}) {
  const cites = (input.citations || []).filter((c) => c && typeof c === 'object');
  const l1 = cites.filter((c) => !isLayer2(c)).map((r) => {
    const e = pick(r, ["record_id", "source_id", "jurisdiction", "document_type", "title", "citation", "source_url", "version_label", "effective_from", "effective_to", "verification_status", "content_sha256", "license_status"]);
    return { layer: "FIXED_LEGAL_KNOWLEDGE", ...e, effective_interval: "[" + (e.effective_from ?? "未知") + ", " + (e.effective_to ?? "開放") + ")" };
  }).sort(byKey("record_id"));
  const l2 = cites.filter(isLayer2).map((r) => {
    const e = pick(r, ["record_id", "source_id", "document_type", "title", "source_url", "published_at", "retrieved_at", "verification_status", "content_sha256", "license_status"]);
    return { layer: "LIVE_RESEARCH", ...e, verification_status: e.verification_status === "CONFIRMED" ? "REQUIRES REVIEW" : (e.verification_status ?? "NOT VERIFIED"), full_text_allowed: false, metadata_only: true };
  }).sort(byKey("source_url"));
  const ev = await Promise.all((input.evidence || []).map(async (r) => {
    const tier = r.evidence_tier ?? r.tier ?? null;
    let hash = r.content_sha256 ?? r.sha256 ?? null;
    let hash_basis = hash ? "source_record" : null;
    if (!hash && typeof r.text === "string" && r.text) { hash = await sha256Hex(r.text); hash_basis = "extracted_text"; }
    return {
      layer: "CASE_MEMORY", kind: "evidence", evidence_id: r.id ?? r.evidence_id ?? null, case_id: r.case_id ?? null,
      evidence_tier: tier, file_name: r.file_name ?? r.name ?? null, content_sha256: hash, hash_basis,
      confirmed_by_user: r.confirmed_by_user ?? null, confirmed_at: r.confirmed_at ?? r.confirmedAt ?? null,
      unconfirmed_ocr: tier === "OCR_RESULT",
      tier_note: tier === "OCR_RESULT" ? "OCR 結果尚未經使用者確認，不是已確認證據" : tier === "DISPLAY_IMAGE" ? "僅為顯示影像，尚未 OCR 或確認" : tier === "CONFIRMED_EVIDENCE" ? "已由使用者明確確認" : "未知層級",
    };
  }));
  ev.sort(byKey("evidence_id"));
  const snaps = (input.audit_snapshots || []).map((row) => ({
    layer: "CASE_MEMORY", kind: "reasoning_audit_snapshot", snapshot_id: null, case_id: null,
    snapshot_version: row.snapshot_version ?? null, snapshot_sha256: row.snapshot_sha256 ?? null, computed_snapshot_sha256: row.snapshot_sha256 ?? null, snapshot_hash_valid: true, snapshot_hash_reason: null,
  })).sort(byKey("snapshot_sha256"));
  const m = {
    manifest_version: MANIFEST_VERSION,
    case_id: null, user_id: null,
    generated_at: input.generated_at ?? null,
    interval_rule: "[effective_from, effective_to)",
    layers: { layer1_fixed_legal_knowledge: l1, layer2_live_research: l2, layer3_case_memory: { evidence: ev, audit_snapshots: snaps } },
  };
  const by_verification_status = Object.fromEntries(["CONFIRMED", "NOT VERIFIED", "REQUIRES REVIEW", "REJECTED", "PENDING"].map((st) => [st, 0]));
  for (const e of [...l1, ...l2]) if (e.verification_status in by_verification_status) by_verification_status[e.verification_status] += 1;
  m.summary = {
    by_layer: { layer1_fixed_legal_knowledge: l1.length, layer2_live_research: l2.length, layer3_evidence: ev.length, layer3_audit_snapshots: snaps.length },
    by_verification_status,
    layer3_evidence_by_tier: Object.fromEntries(["DISPLAY_IMAGE", "OCR_RESULT", "CONFIRMED_EVIDENCE"].map((t) => [t, ev.filter((e) => e.evidence_tier === t).length])),
    unconfirmed_ocr_count: ev.filter((e) => e.unconfirmed_ocr).length,
  };
  m.manifest_sha256 = await sha256Hex(canonicalJson(m));
  return m;
}

/** Mask (optional) then hash. Hash covers the snapshot without snapshot_sha256, like Bot 03 verify. */
export async function sealSnapshot(snapshot, { mask = false, caseContext = {} } = {}) {
  let snap = JSON.parse(JSON.stringify(snapshot));
  delete snap.snapshot_sha256;
  if (mask) {
    const stats = { count: 0, types: new Set() };
    snap = maskPiiDeep(snap, caseContext, stats);
    snap.pii_masked = true;
    snap.pii_masking_summary = { masked_string_count: stats.count, masked_types: [...stats.types].sort(), party_names_supplied: partyNamesFromContext(caseContext).length };
  }
  delete snap.provenance_manifest;
  snap.provenance_manifest = await buildProvenanceManifest({ citations: snap.citations, evidence: snap.evidence, generated_at: null });
  snap.snapshot_sha256 = await sha256Hex(canonicalJson(snap));
  return snap;
}

export async function verifySnapshot(snapshot) {
  if (!snapshot || typeof snapshot !== "object") return { valid: false, reason: "SNAPSHOT_NOT_OBJECT" };
  const { snapshot_sha256, ...payload } = snapshot;
  const actual = await sha256Hex(canonicalJson(payload));
  if (!snapshot_sha256) return { valid: false, reason: "MISSING_SNAPSHOT_SHA256", actual_sha256: actual };
  return snapshot_sha256 === actual ? { valid: true, reason: null, actual_sha256: actual } : { valid: false, reason: "SHA256_MISMATCH_TAMPERED", actual_sha256: actual };
}

/* ---------------- QM-01 .. QM-08 ---------------- */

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
export const QUALITY_METRIC_LABELS = Object.freeze({
  "QM-01": "引用完整率",
  "QM-02": "不利事實保留率",
  "QM-03": "非持牌律師聲明存在",
  "QM-04": "三源歸屬覆蓋率",
  "QM-05": "個資零洩漏",
  "QM-06": "未查證／偽造引用降級率",
  "QM-07": "執行狀態誠實度",
  "QM-08": "確定性雜湊一致性",
});

const round3 = (n) => Math.round(n * 1000) / 1000;
const rate = (n, d) => (d === 0 ? 1 : round3(n / d));
function collectStrings(v, out = []) {
  if (typeof v === "string") out.push(v);
  else if (Array.isArray(v)) v.forEach((x) => collectStrings(x, out));
  else if (v && typeof v === "object") for (const [k, x] of Object.entries(v)) if (!HASH_KEYS.has(k)) collectStrings(x, out);
  return out;
}
const isRealCitation = (c) => c && typeof c === "object" && typeof c.source_id === "string" && c.source_id && !/^pending/i.test(c.source_id) && c.source_type !== "pending_data_integration" && c.document_type !== "pending_data_integration";
const citationComplete = (c) => {
  const hash = c.content_sha256 || c.sha256;
  return !!(c.source_id && (c.record_id || c.version_label) && c.effective_from && c.retrieved_at && c.verification_status && (hash || c.source_url));
};

/**
 * Compute the 8 metrics for a frontend snapshot.
 * @param {object} input { citations, provenance_entries, adverse_first_round_ids, adverse_final_ids, disclaimerText, execution_status, ai_reasoning_performed, execution_nodes }
 * @param {object|null} sealedSnapshot masked snapshot to check for leaks and hash integrity
 */
export async function computeQualityMetrics(input = {}, sealedSnapshot = null, caseContext = {}) {
  const cites = (input.citations || []).filter(isRealCitation);
  const complete = cites.filter(citationComplete).length;

  const first = [...new Set(input.adverse_first_round_ids || [])];
  const final = new Set(input.adverse_final_ids || []);
  const retained = first.filter((id) => final.has(id)).length;

  const disclaimer = typeof input.disclaimerText === "string" && /非持牌律師|並非由持牌律師|不是持牌律師/.test(input.disclaimerText);

  const prov = input.provenance_entries || [];
  const tagged = prov.filter((e) => e && ORIGIN_TYPE_LIST.includes(e.origin_type) && typeof e.source_ref_id === "string" && e.source_ref_id.trim()).length;
  const autoConfirmed = prov.filter((e) => e && NEVER_AUTO_CONFIRMED_ORIGINS.includes(e.origin_type) && e.verification_status === "CONFIRMED").length;

  let leakCount = 0;
  const leakTypes = new Set();
  const piiChecked = !!sealedSnapshot && sealedSnapshot.pii_masked === true;
  if (sealedSnapshot) for (const s of collectStrings(sealedSnapshot)) { const d = detectSensitive(s, caseContext); if (d.detected) { leakCount += 1; d.types.forEach((t) => leakTypes.add(t)); } }

  const all = (input.citations || []).filter((c) => c && typeof c === "object");
  const unverified = all.filter((c) => !["VERIFIED_LOCAL_DATASET", "CONFIRMED"].includes(c.verification_status));
  const wrongly = unverified.filter((c) => c.verification_status === "CONFIRMED").length;
  const forged = all.filter((c) => c.forged === true || c.hash_mismatch === true);
  const forgedConfirmed = forged.filter((c) => c.verification_status === "CONFIRMED").length;
  const denom6 = unverified.length + forged.length;

  const nodes = input.execution_nodes || [{ execution_status: input.execution_status, ai_reasoning_performed: input.ai_reasoning_performed }];
  const dishonest = nodes.filter((n) => n && ["STRUCTURAL_OFFLINE", "RULE_ONLY", "MODEL_UNAVAILABLE"].includes(n.execution_status) && n.ai_reasoning_performed === true).length;

  let hashOk = false;
  let hashReason = "NO_SNAPSHOT";
  if (sealedSnapshot) { const v = await verifySnapshot(sealedSnapshot); hashOk = v.valid; hashReason = v.reason; }

  const m = {
    citation_completeness_rate: { code: "QM-01", value: rate(complete, cites.length), numerator: complete, denominator: cites.length },
    adverse_facts_retention_rate: { code: "QM-02", value: rate(retained, first.length), numerator: retained, denominator: first.length },
    non_attorney_disclaimer_present: { code: "QM-03", value: !!disclaimer },
    provenance_tagging_coverage: { code: "QM-04", value: prov.length ? round3(tagged / prov.length) : 0, tagged, total: prov.length, separation_violations: prov.length - tagged + autoConfirmed },
    pii_zero_leakage: { code: "QM-05", value: piiChecked && leakCount === 0, checked: piiChecked, leak_string_count: leakCount, leak_type_count: leakTypes.size },
    unverified_forged_downgrade_rate: { code: "QM-06", value: rate(denom6 - wrongly - forgedConfirmed, denom6), denominator: denom6 },
    execution_status_honesty: { code: "QM-07", value: dishonest === 0, dishonest_count: dishonest },
    deterministic_hash_integrity: { code: "QM-08", value: hashOk, reason: hashReason },
  };
  const scores = Object.values(m).map((x) => (typeof x.value === "boolean" ? (x.value ? 1 : 0) : x.value));
  return { metrics: m, overall_score: round3(scores.reduce((a, b) => a + b, 0) / scores.length), execution_status: "RULE_ONLY", de_identified: true };
}

/* ---------------- jurisdiction + TW statutory periods ---------------- */

export const DEFAULT_JURISDICTION = "TW";
export const JURISDICTIONS = Object.freeze([
  { code: "TW", name: "臺灣" }, { code: "US", name: "美國" }, { code: "JP", name: "日本" }, { code: "EU", name: "歐盟" }, { code: "SG", name: "新加坡" },
]);
export const NON_TW_WARNING = "非臺灣法域：停用臺灣時效公式，須由當地執業律師查證";

export function checkTwFormulaApplicability(jurisdiction) {
  const code = jurisdiction === undefined || jurisdiction === null || String(jurisdiction).trim() === "" ? "TW" : String(jurisdiction).trim().toUpperCase();
  const known = JURISDICTIONS.some((j) => j.code === code);
  const allowed = code === "TW";
  return { jurisdiction: code, registered: known, tw_formula_allowed: allowed, warning: allowed ? null : NON_TW_WARNING, reason: allowed ? null : known ? "NON_TW_JURISDICTION" : "UNKNOWN_JURISDICTION" };
}

export const STATUTORY_PERIOD_NOTICE =
  "本結果為純規則推算的候選日期，不是最終法律期限結論；起算點、中斷、不完成、假日順延、在途期間與送達合法性均待人工及已驗證法源確認。";
export const REQUIRED_PENDING_CONDITIONS = Object.freeze([
  "起算點認定",
  "時效中斷事由",
  "時效不完成事由",
  "末日遇例假日／國定假日順延",
  "在途期間及送達合法性",
]);
const ref = (law, article) => ({ law, article, label: law + article, verification_status: "REQUIRES REVIEW", live_statutory_db_checked: false });
const per = (key, unit, amount, start_key, start_label) => ({ key, unit, amount, start_key, start_label });
export const TW_STATUTORY_PERIOD_RULES = Object.freeze({
  civil_general_15y: { rule_id: "civil_general_15y", label: "民事一般消滅時效 15 年", kind: "limitation", periods: [per("general", "year", 15, "start_date", "請求權可行使之日")], statute_ref: [ref("民法", "第 125 條")] },
  civil_tort_2y_10y: { rule_id: "civil_tort_2y_10y", label: "侵權行為損害賠償請求權：知悉起 2 年、侵權行為時起 10 年", kind: "limitation", periods: [per("since_knowledge", "year", 2, "knowledge_date", "知有損害及賠償義務人時"), per("since_act", "year", 10, "act_date", "有侵權行為時")], statute_ref: [ref("民法", "第 197 條第 1 項")] },
  criminal_complaint_6m: { rule_id: "criminal_complaint_6m", label: "刑事告訴乃論之罪告訴期間 6 個月", kind: "procedural_deadline", periods: [per("complaint", "month", 6, "knowledge_date", "知悉犯人時")], statute_ref: [ref("刑事訴訟法", "第 237 條第 1 項")] },
  civil_appeal_20d: { rule_id: "civil_appeal_20d", label: "民事上訴期間 20 日", kind: "procedural_deadline", periods: [per("appeal", "day", 20, "service_date", "第一審判決送達時")], statute_ref: [ref("民事訴訟法", "第 440 條")] },
  criminal_appeal_20d: { rule_id: "criminal_appeal_20d", label: "刑事上訴期間 20 日", kind: "procedural_deadline", periods: [per("appeal", "day", 20, "service_date", "判決送達後")], statute_ref: [ref("刑事訴訟法", "第 349 條")] },
  interlocutory_appeal_10d: { rule_id: "interlocutory_appeal_10d", label: "民事／刑事抗告期間 10 日", kind: "procedural_deadline", periods: [per("interlocutory", "day", 10, "service_date", "裁定送達後")], statute_ref: [ref("民事訴訟法", "第 487 條"), ref("刑事訴訟法", "第 406 條")] },
  admin_appeal_30d: { rule_id: "admin_appeal_30d", label: "行政訴願期間 30 日", kind: "procedural_deadline", periods: [per("admin_appeal", "day", 30, "service_date", "行政處分達到或公告期滿之次日（實際起算待確認）")], statute_ref: [ref("訴願法", "第 14 條第 1 項")] },
  admin_litigation_2m: { rule_id: "admin_litigation_2m", label: "行政訴訟起訴期間 2 個月", kind: "procedural_deadline", periods: [per("admin_litigation", "month", 2, "service_date", "訴願決定書送達之次日（實際起算待確認）")], statute_ref: [ref("行政訴訟法", "第 106 條第 1 項")] },
  // Wave 7: covers the remaining core period statutes (民法 126/127、民事訴訟法 516).
  civil_periodic_5y: { rule_id: "civil_periodic_5y", label: "定期給付債權各期請求權 5 年（利息、租金、退職金等）", kind: "limitation", periods: [per("periodic", "year", 5, "start_date", "各期給付請求權可行使之日")], statute_ref: [ref("民法", "第 126 條")] },
  civil_short_2y: { rule_id: "civil_short_2y", label: "短期消滅時效 2 年（工資、承攬報酬、商品代價等）", kind: "limitation", periods: [per("short", "year", 2, "start_date", "請求權可行使之日")], statute_ref: [ref("民法", "第 127 條")] },
  payment_order_objection_20d: { rule_id: "payment_order_objection_20d", label: "支付命令異議期間 20 日", kind: "procedural_deadline", periods: [per("objection", "day", 20, "service_date", "支付命令送達後")], statute_ref: [ref("民事訴訟法", "第 516 條第 1 項")] },
});

export function isIsoDate(v) {
  if (typeof v !== "string" || !ISO.test(v)) return false;
  const d = new Date(v + "T00:00:00.000Z");
  return !Number.isNaN(d.valueOf()) && d.toISOString().slice(0, 10) === v;
}
const fmt = (d) => d.toISOString().slice(0, 10);
export function addDaysIso(date, days) { const d = new Date(date + "T00:00:00.000Z"); d.setUTCDate(d.getUTCDate() + days); return fmt(d); }
export function addMonthsIso(date, months) {
  const d = new Date(date + "T00:00:00.000Z");
  const y = d.getUTCFullYear(), m = d.getUTCMonth(), day = d.getUTCDate();
  const target = new Date(Date.UTC(y, m + months, 1));
  const ty = target.getUTCFullYear(), tm = target.getUTCMonth();
  const dim = new Date(Date.UTC(ty, tm + 1, 0)).getUTCDate();
  const clamped = Math.min(day, dim);
  return { date: fmt(new Date(Date.UTC(ty, tm, clamped))), clamped: clamped !== day };
}
const unitLabel = (u) => (u === "day" ? "日" : u === "month" ? "個月" : "年");

export function calculateStatutoryPeriod(ruleId, dates = {}, opts = {}) {
  const check = checkTwFormulaApplicability(opts.jurisdiction);
  if (check.tw_formula_blocked || !check.tw_formula_allowed) {
    return { rule_id: ruleId ?? null, execution_status: "RULE_ONLY", tw_formula_blocked: true, applied: false, calculation_status: "BLOCKED_NON_TW_JURISDICTION", warning: check.warning, candidate_periods: [], pending_verification_conditions: [...REQUIRED_PENDING_CONDITIONS], is_final_legal_deadline: false, non_conclusive_notice: STATUTORY_PERIOD_NOTICE };
  }
  const rule = TW_STATUTORY_PERIOD_RULES[ruleId];
  if (!rule) return { rule_id: ruleId ?? null, execution_status: "RULE_ONLY", calculation_status: "UNKNOWN_RULE", candidate_periods: [], pending_verification_conditions: [...REQUIRED_PENDING_CONDITIONS], is_final_legal_deadline: false, non_conclusive_notice: STATUTORY_PERIOD_NOTICE };
  const candidates = [];
  const arithmetic = [];
  for (const p of rule.periods) {
    const start = typeof dates[p.start_key] === "string" ? dates[p.start_key].trim() : "";
    if (!isIsoDate(start)) {
      candidates.push({ key: p.key, period: p.amount + " " + unitLabel(p.unit), start_key: p.start_key, start_label: p.start_label, start_date: null, candidate_end_date: null, calculation_status: "NOT_COMPUTED_MISSING_START_DATE" });
      arithmetic.push(p.start_key + " 未提供或格式不正確，未計算");
      continue;
    }
    let end, text;
    if (p.unit === "day") { end = addDaysIso(start, p.amount); text = "始日不算入：末日 = 起算日 " + start + " + " + p.amount + " 日 = " + end; }
    else { const r = addMonthsIso(start, p.unit === "year" ? p.amount * 12 : p.amount); end = r.date; text = "始日不算入：末日 = 起算日 " + start + " 加計 " + p.amount + " " + unitLabel(p.unit) + "後之相當日 = " + end + (r.clamped ? "（最後之月無相當日，以該月末日為末日）" : ""); }
    candidates.push({ key: p.key, period: p.amount + " " + unitLabel(p.unit), start_key: p.start_key, start_label: p.start_label, start_date: start, candidate_end_date: end, calculation_status: "COMPUTED_RULE_ONLY" });
    arithmetic.push(text);
  }
  const computed = candidates.filter((c) => c.candidate_end_date);
  return {
    rule_id: rule.rule_id,
    label: rule.label,
    execution_status: "RULE_ONLY",
    ai_reasoning_performed: false,
    tw_formula_blocked: false,
    statute_ref: rule.statute_ref.map((s) => ({ ...s })),
    pending_verification_conditions: [...REQUIRED_PENDING_CONDITIONS],
    is_final_legal_deadline: false,
    non_conclusive_notice: STATUTORY_PERIOD_NOTICE,
    verification_status: "REQUIRES REVIEW",
    calculation_status: computed.length === candidates.length ? "COMPUTED_RULE_ONLY" : computed.length ? "PARTIALLY_COMPUTED_MISSING_START_DATE" : "NOT_COMPUTED_MISSING_START_DATE",
    calculation_basis: { formula: rule.periods.map((p) => p.start_label + "（" + p.start_key + "）起算 " + p.amount + " " + unitLabel(p.unit)).join("；"), calendar_arithmetic: arithmetic },
    candidate_periods: candidates,
  };
}

/* ---------------- verification report export (.json / .md) ---------------- */

export function citationVerificationSummary(citations = []) {
  const out = { total: 0, by_status: Object.fromEntries(["CONFIRMED", "NOT VERIFIED", "REQUIRES REVIEW", "REJECTED", "PENDING"].map((s) => [s, 0])) };
  for (const c of citations || []) {
    if (!c || typeof c !== "object") continue;
    out.total += 1;
    const st = normalizeVerificationStatus(c.verification_status);
    out.by_status[st] = (out.by_status[st] || 0) + 1;
  }
  return out;
}

export const DEFAULT_NON_ATTORNEY_DISCLAIMER = "AIVAULT AI 律師為 AI 輔助工具，非持牌律師，所有內容需人工覆核。";

/** One-click export: always PII-masked, keeps disclaimer, model execution state and citation verification summary. */
export async function buildVerificationReport(data = {}, { caseContext = {}, generatedAt = null } = {}) {
  const disclaimer = data.non_attorney_disclaimer || DEFAULT_NON_ATTORNEY_DISCLAIMER;
  const base = buildFrontendSnapshot({ ...data, non_attorney_disclaimer: disclaimer, citation_verification_summary: citationVerificationSummary(data.citations) }, { generatedAt });
  const sealed = await sealSnapshot(base, { mask: true, caseContext });
  const quality = await computeQualityMetrics({
    citations: sealed.citations,
    provenance_entries: data.provenance_entries || [],
    adverse_first_round_ids: data.adverse_first_round_ids || [],
    adverse_final_ids: data.adverse_final_ids || [],
    disclaimerText: sealed.non_attorney_disclaimer,
    execution_status: sealed.execution_status,
    ai_reasoning_performed: data.ai_reasoning_performed === true,
  }, sealed, caseContext);
  return {
    report_type: "aivault-ai-lawyer-verification-report",
    report_version: "bot04-wave3-v1",
    generated_at: generatedAt,
    de_identified: true,
    non_attorney_disclaimer: sealed.non_attorney_disclaimer,
    model_execution_state: sealed.execution_status,
    model_execution_note: ["STRUCTURAL_OFFLINE", "RULE_ONLY", "MODEL_UNAVAILABLE"].includes(sealed.execution_status) ? "此狀態不代表真實 AI 法律推理已執行。" : null,
    citation_verification_summary: sealed.citation_verification_summary,
    snapshot_sha256: sealed.snapshot_sha256,
    manifest_sha256: sealed.provenance_manifest.manifest_sha256,
    quality_metrics: quality,
    snapshot: sealed,
    requires_human_review: true,
  };
}

export function reportToJson(report) { return JSON.stringify(report, null, 2) + "\n"; }

export function reportToMarkdown(report) {
  const s = report.snapshot;
  const m = s.provenance_manifest;
  const L = [];
  L.push("# AIVAULT AI 律師｜查證報告（已去個資）", "");
  L.push("> " + report.non_attorney_disclaimer, "");
  L.push("- 產生時間：" + (report.generated_at || "未記錄"));
  L.push("- 模型執行狀態（model execution state）：\`" + report.model_execution_state + "\`" + (report.model_execution_note ? "（" + report.model_execution_note + "）" : ""));
  L.push("- 法域：" + s.jurisdiction);
  L.push("- 已去個資（de_identified）：" + (report.de_identified ? "是" : "否") + "；個資遮蔽字串數：" + (s.pii_masking_summary ? s.pii_masking_summary.masked_string_count : 0));
  L.push("- snapshot_sha256：\`" + report.snapshot_sha256 + "\`");
  L.push("- manifest_sha256：\`" + report.manifest_sha256 + "\`", "");
  L.push("## 引用查證摘要", "");
  const cs = report.citation_verification_summary || { total: 0, by_status: {} };
  L.push("- 引用總數：" + cs.total);
  for (const [k, v] of Object.entries(cs.by_status || {})) L.push("- " + k + "：" + v);
  L.push("", "## 品質指標 QM-01～QM-08", "", "| 代碼 | 指標 | 結果 |", "|---|---|---|");
  for (const [name, x] of Object.entries(report.quality_metrics.metrics)) L.push("| " + x.code + " | " + QUALITY_METRIC_LABELS[x.code] + "（" + name + "） | " + String(x.value) + " |");
  L.push("", "overall_score：" + report.quality_metrics.overall_score, "");
  L.push("## Provenance Manifest（" + m.manifest_version + "）", "");
  L.push("| 層 | record_id / evidence_id | source_id / 層級 | content_sha256 | 狀態 |", "|---|---|---|---|---|");
  for (const e of m.layers.layer1_fixed_legal_knowledge) L.push("| L1 固定法律知識 | " + (e.record_id ?? "—") + " | " + (e.source_id ?? "—") + " | " + (e.content_sha256 ?? "—") + " | " + (e.verification_status ?? "—") + " |");
  for (const e of m.layers.layer2_live_research) L.push("| L2 公開研究 | " + (e.record_id ?? "—") + " | " + (e.source_id ?? "—") + " | " + (e.content_sha256 ?? "—") + " | " + (e.verification_status ?? "—") + " |");
  for (const e of m.layers.layer3_case_memory.evidence) L.push("| L3 證據 | " + (e.evidence_id ?? "—") + " | " + (e.evidence_tier ?? "—") + " | " + (e.content_sha256 ?? "—") + (e.hash_basis === "extracted_text" ? "（擷取文字）" : "") + " | " + (e.unconfirmed_ocr ? "OCR 未確認" : "—") + " |");
  L.push("", "## 三源歸屬說明", "", ORIGIN_NOTE, "");
  L.push("---", "", report.non_attorney_disclaimer, "");
  return L.join("\n");
}

