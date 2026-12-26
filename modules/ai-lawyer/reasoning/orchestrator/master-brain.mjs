import { getLegalDisclaimers } from "../i18n/legal-disclaimers.mjs";
import { tagCaseFactsAndEvidence, summarizeProvenance, assertProvenanceSeparation } from "../core/provenance-tagger.mjs";
import { matchIssueTaxonomy } from "../rules/tw-issue-taxonomy.mjs";
import { buildEnginePromptPack, buildDebateRoundPromptPack, MANDATORY_GUARDRAILS } from "../prompts/engine-prompt-packs.mjs";
import { analyzeTimelineConsistency, timelineIssuesToAdverseFacts } from "../analysis/timeline-consistency.mjs";
import { ENGINE_IDS as ALL_ENGINE_IDS } from "../engines/index.mjs";
import { createReasoningAuditSnapshot } from "../audit/reasoning-audit-log.mjs";
import { deriveInterviewState } from "../interview/intake-interview-machine.mjs";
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
import { createKnowledgeDispatcher } from "../core/knowledge-dispatcher.mjs";
import { checkTwFormulaApplicability, getJurisdiction } from "../jurisdictions/jurisdiction-registry.mjs";
import { toEngineCitationCompat } from "../../data-layer/core/status-adapter.mjs";

const ENGINE_SOURCE_STATUSES = ["VERIFIED_LOCAL_DATASET", "NOT VERIFIED", "pending_data_integration", "REQUIRES_VERIFIED_CITATION"];

/** Wave 3：資料層 20 欄紀錄（第十章狀態或任何舊詞彙）先轉成引擎引用格式，再交給驗證與引擎。 */
function adaptIncomingLegalSources(caseInput) {
  if (!caseInput || typeof caseInput !== "object" || !Array.isArray(caseInput.legal_sources)) return caseInput;
  let changed = false;
  const legal_sources = caseInput.legal_sources.map((s) => {
    if (!s || typeof s !== "object" || Array.isArray(s)) return s;
    if (ENGINE_SOURCE_STATUSES.includes(s.verification_status) && s.source_type) return s;
    changed = true;
    const c = toEngineCitationCompat(s);
    for (const k of ["fact_ids", "contradicted_fact_ids", "fact_alignment", "expected_content_sha256"]) if (s[k] !== undefined) c[k] = s[k];
    return c;
  });
  return changed ? { ...caseInput, legal_sources } : caseInput;
}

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
 * @param {object} [context] { modelAdapter, now, knowledgeDispatcher }
 *   knowledgeDispatcher：可注入的三層知識調度器；未提供時使用無 provider 的預設調度器（0 次外部呼叫）。
 */
export async function runMasterBrain(request, context = {}) {
  const adapter = context.modelAdapter || createOfflineAdapter();
  const ctx = { ...context, modelAdapter: adapter };
  const mode = adapter.verificationMode || "STRUCTURAL_OFFLINE";
  const baseExec = mode === "STRUCTURAL_OFFLINE" ? "STRUCTURAL_OFFLINE" : "RULE_ONLY";
  const rawCaseInput = request && typeof request === "object" && request.case && typeof request.case === "object" ? request.case : request;
  const caseInput = adaptIncomingLegalSources(rawCaseInput);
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
    provenance_summary: summarizeProvenance([]),
    provenance_separation_verified: false,
  });
  try {
    await validateCaseInput(caseInput);
  } catch (err) {
    return fail(err);
  }

  const followUps = buildProactiveFollowUps(caseInput);
  const dispatch = buildKnowledgeDispatch(caseInput, options);

  // 三層知識調度（注入式）。調度取得的固定知識庫紀錄會併入案件的 legal_sources 供引擎引用。
  const dispatcher = context.knowledgeDispatcher || createKnowledgeDispatcher();
  const kc = caseInput.knowledge_context && typeof caseInput.knowledge_context === "object" ? caseInput.knowledge_context : {};
  const dispatchResult = await dispatcher.dispatchAll({
    case_id: caseInput.case_id,
    target_date: kc.as_of_date || (caseInput.key_dates && caseInput.key_dates.event_date) || undefined,
    fixed_query: { target_date: kc.as_of_date || (caseInput.key_dates && caseInput.key_dates.event_date) || undefined, query: caseInput.case_summary },
    live_query: options.live_query !== undefined ? options.live_query : null,
    case_context: { case_id: caseInput.case_id, ...(caseInput.privacy_context || {}) },
  });
  let engineInput = caseInput;
  const dispatchedFixed = list(dispatchResult.fixed_knowledge_base.records);
  if (dispatchedFixed.length) {
    const mapped = dispatchedFixed.map((r) => ({
      ...r,
      sha256: r.sha256 || r.content_sha256 || null,
      // 固定知識庫的 verification_status 使用資料層詞彙；引擎輸入只接受舊詞彙，未經本引擎驗證者一律降為 NOT VERIFIED。
      source_verification_status: r.verification_status ?? null,
      verification_status: ENGINE_SOURCE_STATUSES.includes(r.verification_status) ? r.verification_status : "NOT VERIFIED",
    }));
    engineInput = {
      ...caseInput,
      legal_sources: [...list(caseInput.legal_sources), ...mapped],
      knowledge_context: { ...kc, fixed_knowledge_base: [...list(kc.fixed_knowledge_base), ...dispatchedFixed] },
    };
  }
  if (options.document_type && !engineInput.requested_document_type) engineInput = { ...engineInput, requested_document_type: options.document_type };

  // Wave 9：自動比對臺灣 8 類爭點分類（依 jurisdiction），並把時間軸檢查結果注入 adverse_facts_hint，
  // 讓各引擎與六輪辯論（含第 4 輪證據重新檢查）都能取得。
  const jurisdiction = txt(engineInput.jurisdiction) || "TW";
  const taxonomyMatch = matchIssueTaxonomy(engineInput, { jurisdiction });
  const asOfDate = txt(options.as_of_date) || txt(engineInput.as_of_date) || txt(engineInput.knowledge_context && engineInput.knowledge_context.as_of_date) || null;
  const timelineAnalysis = analyzeTimelineConsistency(engineInput, { jurisdiction, as_of_date: asOfDate, case_type_id: taxonomyMatch.best_match ? taxonomyMatch.best_match.case_type_id : null });
  const timelineAdverse = timelineIssuesToAdverseFacts(timelineAnalysis);
  const taxonomyContext = taxonomyMatch.best_match && taxonomyMatch.tw_taxonomy_applicable !== false && taxonomyMatch.taxonomy
    ? {
        case_type_id: taxonomyMatch.taxonomy.case_type_id,
        label: taxonomyMatch.taxonomy.label,
        issue_tree: taxonomyMatch.taxonomy.issue_tree,
        required_evidence_checklist: taxonomyMatch.taxonomy.required_evidence_checklist,
        common_opponent_defenses: taxonomyMatch.taxonomy.common_opponent_defenses,
      }
    : null;
  engineInput = {
    ...engineInput,
    ...(taxonomyContext ? { issue_taxonomy_context: taxonomyContext } : {}),
    ...(timelineAdverse.length ? { adverse_facts_hint: [...list(engineInput.adverse_facts_hint), ...timelineAdverse.map((a) => ({ description: a.description }))] } : {}),
  };
  const engineResults = [];
  if (options.run_all_engines !== false) {
    for (const id of ENGINE_IDS) engineResults.push(await ENGINES[id].run(engineInput, ctx));
  }
  const debate = options.run_debate === false ? null : await runSixRoundDebate(engineInput, ctx);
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
    knowledge_dispatch_result: dispatchResult,
    engines_orchestrated: engineResults.map((r) => r.engine_id),
    engine_results: engineResults,
    document: (engineResults.find((r) => r.engine_id === "11-legal-documents") || { output: null }).output,
    debate,
    debate_rounds: debate ? debate.rounds.map((r) => ({ round: r.round, name: r.name, status: r.status })) : [],
    adverse_facts: adverse,
    data_citations: citations,
    requires_human_review: true,
    not_licensed_attorney_disclaimer: NOT_LICENSED_ATTORNEY_DISCLAIMER,
    interview_session: (() => { const { session } = deriveInterviewState(engineInput); return session; })(),
    interview_summary: (() => { const { summary } = deriveInterviewState(engineInput); return summary; })(),
    jurisdiction_guard: (() => {
      const check = checkTwFormulaApplicability(caseInput.jurisdiction);
      const e09 = engineResults.find((r) => r.engine_id === "09-procedure-limitation-risk");
      return {
        ...check,
        registered_jurisdictions: check.jurisdiction_codes.map((c) => { const j = getJurisdiction(c); return { code: c, phase_status: j ? j.phase_status : "UNREGISTERED" }; }),
        engine_09_tw_formula_blocked: e09 && e09.output ? e09.output.tw_formula_blocked === true : null,
      };
    })(),
  };
  if (result.jurisdiction_guard.tw_formula_blocked) {
    result.cross_border_jurisdiction_warning = result.jurisdiction_guard.cross_border_jurisdiction_warning;
    result.governing_law_notice = result.jurisdiction_guard.governing_law_notice;
    if (result.verification_status !== "PENDING") result.verification_status = "REQUIRES REVIEW";
  }
  {
    const entries = engineResults.flatMap((r) => list(r.provenance_entries));
    if (debate) for (const r of list(debate.rounds)) for (const e of list(r.provenance_entries)) if (e && e.kind === "debate_round_conclusion") entries.push(e);
    if (!engineResults.length && !debate) entries.push(...tagCaseFactsAndEvidence(engineInput).entries);
    const summary = summarizeProvenance(entries);
    result.provenance_summary = summary;
    result.provenance_separation_verified = assertProvenanceSeparation(entries).separation_verified;
  }
  result.issue_taxonomy_match = taxonomyMatch;
  result.timeline_consistency = timelineAnalysis;
  if (timelineAdverse.length) result.adverse_facts = mergeAdverseFacts(result.adverse_facts, timelineAdverse);
  if (options.include_prompt_bundle === true) {
    const enginePrompts = {};
    for (const id of ALL_ENGINE_IDS) enginePrompts[id] = buildEnginePromptPack(id, engineInput);
    const debatePrompts = {};
    for (let n = 1; n <= 6; n += 1) debatePrompts["round_" + n] = buildDebateRoundPromptPack(n, engineInput);
    result.prompt_bundle = {
      engine_prompts: enginePrompts,
      debate_prompts: debatePrompts,
      engine_prompt_count: Object.keys(enginePrompts).length,
      debate_prompt_count: Object.keys(debatePrompts).length,
      validator_ready: true,
      validator: { function: "validateModelRawResponse", mandatory_guardrails: MANDATORY_GUARDRAILS.map((g) => g.id), on_violation: { valid: false, execution_status: "REQUIRES_REVIEW", fallback_execution_status: "RULE_ONLY" } },
      execution_status: baseExec,
      external_calls: 0,
      model_called: false,
    };
  }
  // Wave 13：依法域自動附上聲明組合（只新增欄位，不改既有欄位）。
  result.jurisdiction_disclaimer_bundle = getLegalDisclaimers(caseInput.jurisdiction ?? "TW");
  if (failed) result.error = failed.error;
  assertNotImpersonatingAI(result);
  return result;
}

/** Wave 4（選用）：執行 Master Brain 並同時產生不可變稽核快照。不改變 runMasterBrain 本身的輸出。 */
export async function runMasterBrainWithAudit(request, context = {}, auditOptions = {}) {
  const result = await runMasterBrain(request, context);
  const caseInput = request && typeof request === "object" && request.case && typeof request.case === "object" ? request.case : request;
  const enriched = {
    ...result,
    case_id: result.case_id ?? (caseInput && caseInput.case_id) ?? null,
    jurisdiction: result.jurisdiction ?? (caseInput && caseInput.jurisdiction) ?? "TW",
  };
  const audit_snapshot = createReasoningAuditSnapshot(enriched, {
    ...auditOptions,
    caseContext: auditOptions.caseContext || (caseInput && caseInput.privacy_context) || {},
  });
  return { result, audit_snapshot };
}
