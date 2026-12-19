/**
 * 藍圖第 7 章：AI Lawyer Master Brain（主控大腦）純契約編排骨架。
 *
 * - 主動追問（proactive_follow_up_questions）：因事實缺漏、證據未查證、時效日期不確定而觸發。
 * - 三層知識調度契約（knowledge_dispatch）：fixed_knowledge_base / live_web_search / case_memory，
 *   層代碼對齊 PR #157 的 DATA_LAYERS。本骨架只做調度「計畫」與資料範圍檢查，不發出網路請求、不讀寫資料庫。
 * - 編排 12 個引擎與六輪閉環辯論。
 * - 不產生虛構法條或判決；所有輸出附執行狀態與查證狀態。
 */
import { ENGINES, ENGINE_IDS } from "../engines/index.mjs";
import { runSixRoundDebate } from "./six-round-debate.mjs";
import { STATUS, toEngineError } from "../core/errors.mjs";
import { validateCaseInput } from "../core/validator.mjs";
import { mergeAdverseFacts, NOT_LICENSED_ATTORNEY_DISCLAIMER, normalizeLegalSources } from "../core/guardrails.mjs";
import { createOfflineAdapter } from "../core/free-model-adapter.mjs";
import { executionNotice, assertNotImpersonatingAI } from "../core/execution-status.mjs";
import { KNOWLEDGE_LAYERS, STANDARD_FIELDS_20, toBlueprintVerification } from "../core/blueprint-contract.mjs";
import { assertCaseMemoryScope } from "../../data-layer/core/legal-data-contract.mjs";

const list = (v) => (Array.isArray(v) ? v : []);
const txt = (v) => (typeof v === "string" ? v.trim() : "");

/** 主動追問：事實缺漏、證據未查證、時效日期不確定。 */
export function buildProactiveFollowUps(caseInput = {}) {
  const out = [];
  const add = (trigger, question, related_ids = []) =>
    out.push({ question_id: "fu-" + (out.length + 1), trigger, question, related_ids, status: "PENDING" });
  const facts = list(caseInput.facts);
  const evidence = list(caseInput.evidence);
  const kd = caseInput.key_dates || {};

  if (!facts.length) add("missing_facts", "請依時間順序說明事情經過，包含日期、地點與相關人物。");
  const undated = facts.filter((f) => f && !txt(f.date)).map((f, i) => txt(f.id) || "fact-" + (i + 1));
  if (undated.length) add("missing_facts", "請補充以下事件的發生日期：" + undated.join("、"), undated);
  if (!txt(caseInput.client_role)) add("missing_facts", "您在本案中的程序身分是什麼（例如請求方或被請求方）？");
  if (!evidence.length) add("missing_facts", "目前有哪些可以支持或釐清事實的資料或文件？");

  for (const [i, e] of evidence.entries()) {
    const id = txt(e && e.id) || "evidence-" + (i + 1);
    if (e && e.available === false) add("unverified_evidence", "證據「" + txt(e.description) + "」目前無法取得，能否提供原件或替代資料？", [id]);
    if (e && e.authenticity_status !== "verified") add("unverified_evidence", "證據「" + txt(e && e.description) + "」的來源與真實性如何確認？是否有原件？", [id]);
  }

  const deadlines = list(caseInput.procedural_deadlines);
  const startKnown = txt(kd.limitation_start_date) || txt(kd.knowledge_date) || deadlines.some((d) => txt(d && d.start_date));
  if (!startKnown) add("uncertain_limitation_date", "您是哪一天知道這件事、收到通知或權利受到侵害？這會影響時效起算。");
  if (!txt(kd.event_date)) add("uncertain_limitation_date", "關鍵事件發生在哪一天？這會影響適用的法規版本。");
  return out;
}

/** 三層知識調度契約（只產生計畫，不執行外部呼叫）。 */
export function buildKnowledgeDispatch(caseInput = {}, options = {}) {
  const kc = caseInput.knowledge_context && typeof caseInput.knowledge_context === "object" ? caseInput.knowledge_context : {};
  const caseId = txt(caseInput.case_id) || null;
  const fixed = list(kc.fixed_knowledge_base);
  const live = list(kc.live_web_search);
  let memory = list(kc.case_memory);
  let memoryScope = { status: "NOT_CHECKED", rejected_count: 0 };
  if (memory.length) {
    if (!caseId) {
      memoryScope = { status: "REJECTED", rejected_count: memory.length, reason: "CASE_ID_REQUIRED" };
      memory = [];
    } else {
      try {
        memory = assertCaseMemoryScope(memory, caseId);
        memoryScope = { status: "CONFIRMED", rejected_count: 0 };
      } catch (err) {
        memoryScope = { status: "REJECTED", rejected_count: (err && err.details && err.details.rejected_count) || memory.length, reason: (err && err.code) || "CROSS_CASE_DATA_LEAK" };
        memory = [];
      }
    }
  }
  const layer = (key, records, connected, note) => ({
    layer_key: key,
    data_layer: KNOWLEDGE_LAYERS[key],
    record_count: records.length,
    connected,
    status: records.length ? "REQUIRES REVIEW" : "PENDING",
    note,
  });
  return {
    contract_version: "master-brain-dispatch-v1",
    standard_fields: [...STANDARD_FIELDS_20],
    fixed_knowledge_base: layer("fixed_knowledge_base", fixed, false, "固定法律知識庫尚未實際連線；僅使用呼叫端提供的版本紀錄。"),
    live_web_search: {
      ...layer("live_web_search", live, false, "即時網路搜尋尚未連線；本骨架不發出任何網路請求。搜尋結果只是時間點快照，不能取代固定知識庫。"),
      requested: options.request_live_search === true,
      executed: false,
    },
    case_memory: { ...layer("case_memory", memory, false, "案件專屬記憶尚未連線；僅接受同一 case_id 的紀錄。"), case_id: caseId, scope_check: memoryScope },
    network_calls_performed: 0,
    paid_api_calls_performed: 0,
  };
}

/**
 * @param {object} request { case, options?: { run_all_engines?, run_debate?, request_live_search? } }
 * @param {object} [context] { modelAdapter, now }
 */
export async function runMasterBrain(request, context = {}) {
  const adapter = context.modelAdapter || createOfflineAdapter();
  const ctx = { ...context, modelAdapter: adapter };
  const mode = adapter.verificationMode || "STRUCTURAL_OFFLINE";
  const baseExec = mode === "STRUCTURAL_OFFLINE" ? "STRUCTURAL_OFFLINE" : "RULE_ONLY";
  const caseInput = request && typeof request === "object" && request.case && typeof request.case === "object" ? request.case : request;
  const options = (request && request.options) || {};
  const fail = (err) => ({
    ok: false,
    status: STATUS.BLOCKED,
    verification_status: "PENDING",
    execution_status: err && err.code === "FREE_QUOTA_EXHAUSTED" ? "MODEL_UNAVAILABLE" : baseExec,
    ai_reasoning_performed: false,
    proactive_follow_up_questions: [],
    knowledge_dispatch: null,
    engine_results: [],
    debate: null,
    adverse_facts: [],
    data_citations: normalizeLegalSources({}, "master-brain"),
    requires_human_review: true,
    not_licensed_attorney_disclaimer: NOT_LICENSED_ATTORNEY_DISCLAIMER,
    error: toEngineError(err, "master-brain"),
  });
  try {
    await validateCaseInput(caseInput);
  } catch (err) {
    return fail(err);
  }

  const followUps = buildProactiveFollowUps(caseInput);
  const dispatch = buildKnowledgeDispatch(caseInput, options);
  const engineResults = [];
  if (options.run_all_engines !== false) {
    for (const id of ENGINE_IDS) engineResults.push(await ENGINES[id].run(caseInput, ctx));
  }
  const debate = options.run_debate === false ? null : await runSixRoundDebate(caseInput, ctx);
  const failed = engineResults.find((r) => r.error) || (debate && debate.error ? debate : null);
  const adverse = mergeAdverseFacts(...engineResults.map((r) => r.adverse_facts), debate ? debate.adverse_facts : []);
  const citations = [];
  const seen = new Set();
  for (const s of engineResults.flatMap((r) => list(r.legal_sources)).concat(engineResults.length ? [] : normalizeLegalSources(caseInput, "master-brain"))) {
    const k = s.source_id + "|" + (s.record_id || "");
    if (!seen.has(k)) { seen.add(k); citations.push({ ...s, blueprint_verification_status: s.blueprint_verification_status || toBlueprintVerification(s.verification_status) }); }
  }
  const quotaHit = failed && failed.error && failed.error.code === "FREE_QUOTA_EXHAUSTED";
  const execution = quotaHit
    ? "MODEL_UNAVAILABLE"
    : engineResults.some((r) => r.execution_status === "MODEL_AVAILABLE") ? "MODEL_AVAILABLE" : baseExec;
  const result = {
    ok: !failed,
    status: failed ? STATUS.BLOCKED : STATUS.NOT_VERIFIED,
    verification_status: failed ? "PENDING" : "NOT VERIFIED",
    execution_status: execution,
    execution_notice: executionNotice(execution),
    ai_reasoning_performed: execution === "MODEL_AVAILABLE",
    proactive_follow_up_questions: followUps,
    knowledge_dispatch: dispatch,
    engines_orchestrated: engineResults.map((r) => r.engine_id),
    engine_results: engineResults,
    debate,
    debate_rounds: debate ? debate.rounds.map((r) => ({ round: r.round, name: r.name, status: r.status })) : [],
    adverse_facts: adverse,
    data_citations: citations,
    requires_human_review: true,
    not_licensed_attorney_disclaimer: NOT_LICENSED_ATTORNEY_DISCLAIMER,
  };
  if (failed) result.error = failed.error;
  assertNotImpersonatingAI(result);
  return result;
}
