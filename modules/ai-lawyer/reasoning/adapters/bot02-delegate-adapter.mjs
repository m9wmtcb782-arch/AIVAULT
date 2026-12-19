/**
 * Wave 8：Bot 02 資料層委派轉接器（純依賴注入）。
 *
 * 唯讀盤點：origin/feat/ai-lawyer-bot02-data @ 8525886203ec60605d5669b39a707d3f900e49bb
 * - modules/ai-lawyer/data/query/statute-search.mjs
 *     searchStatutes(query, data = {}, options = {}) → { query, parsed, total, results, excluded_rule }
 *     verifyStatuteCitation(query, records, options = {}) → { record, article, verification_status, reason, ... }
 *     diffStatuteVersions(oldVersion, newVersion, options = {})
 * - modules/ai-lawyer/data/parsers/judgment-parser.mjs
 *     parseJudgmentText(text, options = {})；parseJudicialOpenData(doc, { retrieved_at } = {})
 *     parseUploadedTxt(text, { file_name, retrieved_at, source_url } = {})；parseUploadedPdf(input, options = {})
 * - modules/ai-lawyer/data/case-memory/case-memory-store.mjs
 *     createInMemoryCaseMemoryStore() / createLocalPgCaseMemoryStore(env)
 *     store.listFacts(user_id, case_id)、listEvidence(user_id, case_id)、listDebateRounds、listCitationAudits、
 *     appendReasoningAuditSnapshot / listReasoningAuditSnapshots 等，皆以 (user_id, case_id) 限定範圍。
 *
 * 本模組不 import Bot 02 分支的任何檔案；呼叫端把 Bot 02 模組（或其 mock）注入。
 * 只呼叫注入的本機函式，不發出網路請求。
 */
import { normalizeIngestionStatus, normalizeVerificationStatus } from "../../data-layer/core/status-adapter.mjs";
import { checkStandardFields, isEffectiveOn, STANDARD_FIELDS_20 } from "../core/blueprint-contract.mjs";

export const BOT02_AUDITED_COMMIT = "8525886203ec60605d5669b39a707d3f900e49bb";

const list = (v) => (Array.isArray(v) ? v : []);
const txt = (v) => (typeof v === "string" ? v.trim() : "");
const ISO = /^\d{4}-\d{2}-\d{2}$/;

/** 將 Bot 02 紀錄正規化：ingestion_status、第十章查證狀態、20 欄檢查、半開區間檢查。CONFIRMED 不會因此升級。 */
export function normalizeBot02Record(rec, options = {}) {
  const r = rec && typeof rec === "object" ? { ...rec } : {};
  const ing = normalizeIngestionStatus(r.ingestion_status);
  const ver = normalizeVerificationStatus(r.verification_status);
  const conf = checkStandardFields(r);
  const asOf = txt(options.as_of_date);
  const out = {
    ...r,
    ingestion_status: ing.ingestion_status,
    ingestion_status_recognized: ing.recognized,
    verification_status: ver.verification_status,
    standard_fields_conformant: conf.conformant,
    missing_fields: conf.missing_fields,
  };
  if (asOf && ISO.test(asOf)) {
    out.effective_on_as_of_date = isEffectiveOn(r, asOf);
    out.interval_rule = "[effective_from, effective_to)";
  }
  if (out.verification_status === "CONFIRMED" && (!conf.conformant || !/^[a-f0-9]{64}$/i.test(txt(r.content_sha256)))) {
    out.verification_status = "REQUIRES REVIEW";
    out.downgrade_reason = "CONFIRMED_WITHOUT_CONFORMANT_FIELDS_OR_HASH";
  }
  return out;
}

function pick20(r) {
  const o = {};
  for (const f of STANDARD_FIELDS_20) o[f] = r && r[f] !== undefined ? r[f] : null;
  return o;
}

function worstStatus(records, fallback = "NOT VERIFIED") {
  const order = ["REJECTED", "REQUIRES REVIEW", "NOT VERIFIED", "PENDING", "CONFIRMED"];
  const ss = records.map((r) => r.verification_status);
  if (!ss.length) return fallback;
  if (ss.includes("REJECTED")) return "REJECTED";
  if (ss.every((s) => s === "CONFIRMED")) return "CONFIRMED";
  for (const s of order) if (ss.includes(s) && s !== "CONFIRMED") return s;
  return fallback;
}

function result(data, sources, status, extra = {}) {
  return { status: 200, data, sources, verification_status: status, execution_status: "STRUCTURAL_OFFLINE", ...extra };
}

/**
 * @param {object} deps { statuteSearch, judgmentParser, caseMemoryStore }
 *   statuteSearch: Bot 02 statute-search 模組（或含相同函式的物件）
 *   judgmentParser: Bot 02 judgment-parser 模組
 *   caseMemoryStore: 保留給需要案件記憶的呼叫端（本委派不讀寫案件記憶）
 * @param {object} [options] { statuteData, statuteRecords, judgmentRecords, judgmentDocuments }
 */
export function createBot02DataLayerDelegates(deps = {}, options = {}) {
  const ss = deps.statuteSearch || null;
  const jp = deps.judgmentParser || null;

  const statutes = async ({ body = {}, query = {} }) => {
    const req = { ...query, ...body };
    const q = txt(req.query) || [txt(req.law_name), txt(req.article)].filter(Boolean).join("") || txt(req.source_id) || txt(req.record_id);
    const asOf = txt(req.as_of_date) || null;
    const data = req.statute_data || options.statuteData || {};
    const records = list(req.statute_records || options.statuteRecords || data.records);
    const search = ss && typeof ss.searchStatutes === "function" ? ss.searchStatutes(q, data, { jurisdiction: txt(req.jurisdiction) || "TW" }) : { results: [], total: 0 };
    let verification = null;
    if (ss && typeof ss.verifyStatuteCitation === "function" && records.length) {
      verification = ss.verifyStatuteCitation(q, records, { as_of_date: asOf || undefined, jurisdiction: txt(req.jurisdiction) || "TW" });
    }
    const normalizedRecords = records.map((r) => normalizeBot02Record(r, { as_of_date: asOf }));
    let applicable = null;
    if (asOf) applicable = normalizedRecords.filter((r) => r.effective_on_as_of_date);
    const status = verification ? normalizeVerificationStatus(verification.verification_status).verification_status : "NOT VERIFIED";
    return result(
      {
        query: q,
        search_total: search.total ?? list(search.results).length,
        search_results: list(search.results),
        records: normalizedRecords,
        applicable_versions: applicable,
        citation_verification: verification,
        as_of_date: asOf,
        interval_rule: "[effective_from, effective_to)",
        source: "Bot 02 statute-search (injected)",
      },
      normalizedRecords.map(pick20),
      status,
    );
  };

  const judgments = async ({ body = {}, query = {} }) => {
    const req = { ...query, ...body };
    const q = txt(req.query) || txt(req.case_number) || txt(req.court) || txt(req.record_id);
    const parsedDocs = [];
    if (jp) {
      for (const d of list(req.judgment_documents || options.judgmentDocuments)) {
        if (typeof d === "string" && typeof jp.parseUploadedTxt === "function") parsedDocs.push(jp.parseUploadedTxt(d, { retrieved_at: req.retrieved_at }));
        else if (d && typeof d === "object" && typeof jp.parseJudicialOpenData === "function") parsedDocs.push(jp.parseJudicialOpenData(d, { retrieved_at: req.retrieved_at }));
      }
      if (txt(req.judgment_text) && typeof jp.parseJudgmentText === "function") parsedDocs.push({ source_format: "text", parsed: jp.parseJudgmentText(req.judgment_text) });
    }
    const fromDocs = parsedDocs.map((p) => p.record).filter(Boolean);
    const pool = [...list(req.judgment_records || options.judgmentRecords), ...fromDocs];
    const norm = (s) => String(s ?? "").replace(/\s+/g, "");
    const hits = pool.filter((r) => {
      if (!q) return true;
      const hay = [r.title, r.citation, r.record_id, r.source_id].map(norm).join("|");
      return hay.includes(norm(q)) || norm(q).split("").length === 0;
    }).map((r) => normalizeBot02Record(r));
    return result(
      {
        query: q,
        records: hits,
        parsed_documents: parsedDocs.map((p) => ({ source_format: p.source_format ?? null, parsed: p.parsed ?? null, missing_fields: p.missing_fields ?? [] })),
        judicial_source_status: "BLOCKED",
        note: "司法院裁判來源目前 BLOCKED；僅處理已注入的紀錄或使用者提供的文件，結果均須人工覆核。",
        source: "Bot 02 judgment-parser (injected)",
      },
      hits.map(pick20),
      hits.length ? worstStatus(hits) : "NOT VERIFIED",
    );
  };

  const research = async ({ body = {}, query = {} }) => {
    const req = { ...query, ...body };
    const q = txt(req.query);
    const data = req.statute_data || options.statuteData || {};
    const s = ss && typeof ss.searchStatutes === "function" ? ss.searchStatutes(q, data, { jurisdiction: txt(req.jurisdiction) || "TW" }) : { results: [] };
    const jpool = list(req.judgment_records || options.judgmentRecords).map((r) => normalizeBot02Record(r));
    const jhits = jpool.filter((r) => !q || [r.title, r.citation].some((x) => typeof x === "string" && x.includes(q)));
    return result(
      {
        query: q,
        results: { statutes: list(s.results), judgments: jhits },
        live_research_performed: false,
        note: "僅查詢注入的本機資料；未進行即時網路檢索。",
        source: "Bot 02 statute-search + judgment records (injected)",
      },
      jhits.map(pick20),
      "NOT VERIFIED",
    );
  };

  return { statutes, judgments, research };
}

/**
 * 產生知識調度器第 1 層與第 3 層 provider。
 * @param {object} deps { statuteSearch, caseMemoryStore }
 * @param {object} [options] { statuteData, statuteRecords, userId, query }
 */
export function createBot02KnowledgeProviders(deps = {}, options = {}) {
  const ss = deps.statuteSearch || null;
  const store = deps.caseMemoryStore || null;

  const fixedKnowledgeProvider = {
    async queryFixed(q = {}) {
      const query = txt(q.query) || txt(q.fixed_query) || txt(options.query);
      const data = options.statuteData || {};
      let records = list(options.statuteRecords || data.records);
      if (!records.length && ss && typeof ss.searchStatutes === "function" && query) {
        records = list(ss.searchStatutes(query, data, { jurisdiction: txt(q.jurisdiction) || "TW" }).results);
      }
      const asOf = txt(q.target_date) || txt(q.as_of_date);
      return { records: records.map((r) => normalizeBot02Record(r, { as_of_date: asOf })), provider: "bot02-fixed-knowledge", network_calls: 0 };
    },
  };

  const caseMemoryProvider = {
    async loadCaseMemory(q = {}) {
      const caseId = txt(q.case_id);
      const userId = txt(q.user_id) || txt(options.userId);
      if (!store || !caseId) return { records: [] };
      if (!userId) {
        const e = new Error("CASE_MEMORY_USER_ID_REQUIRED");
        e.code = "CASE_MEMORY_USER_ID_REQUIRED";
        throw e;
      }
      const facts = typeof store.listFacts === "function" ? list(await store.listFacts(userId, caseId)) : [];
      const evidence = typeof store.listEvidence === "function" ? list(await store.listEvidence(userId, caseId)) : [];
      const rows = [...facts, ...evidence]
        .filter((r) => r && (!r.case_id || r.case_id === caseId))
        .map((r) => ({ ...r, case_id: r.case_id || caseId, layer: "CASE_MEMORY" }));
      return { records: rows, provider: "bot02-case-memory", network_calls: 0 };
    },
  };

  return { fixedKnowledgeProvider, caseMemoryProvider };
}
