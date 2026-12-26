/**
 * Wave 3：零網路 Router Handler，供 Bot 01 掛入 Edge Function legal-research 的 route 多路由分流。
 *
 * 對齊依據（唯讀檢視）：
 * - Bot 04 frontend/api/legal-api-client.js：multiplexer 模式 POST /functions/v1/legal-research?route=<route>，
 *   body 同時帶 { route, ...payload }（routePlacement 可為 query / body / query+body）。
 *   前端只讀取 HTTP 回應的 JSON，非 2xx 時讀 data.error?.message || data.error || data.message；
 *   執行狀態讀 execution_status（或 data.execution_status）。
 * - Bot 01 contracts/unified-api.schema.json：共同回應必要欄位 ok、route、jurisdiction、data、sources、
 *   verification_status、execution_status、requires_human_review、ai_disclosure、generated_at；
 *   錯誤碼 INVALID_ROUTE、UNAUTHORIZED、FORBIDDEN_CASE_ACCESS、FREE_QUOTA_EXHAUSTED、MISSING_LEGAL_SOURCE、
 *   CONFIDENTIAL_IN_PUBLIC_SEARCH、VERSION_CONFLICT、INTERNAL_ERROR。
 *
 * 回傳純物件 { status, body }：status 為 HTTP 風格狀態碼，body 為共同回應。不設定任何標頭、不做 CORS、不連網。
 * 登入與案件存取控制由掛載端（Bot 01）負責。
 */
import { ENGINES } from "../engines/index.mjs";
import { runSixRoundDebate } from "../orchestrator/six-round-debate.mjs";
import { runMasterBrain } from "../orchestrator/master-brain.mjs";
import { createOfflineAdapter } from "../core/free-model-adapter.mjs";
import { NOT_LICENSED_ATTORNEY_DISCLAIMER } from "../core/guardrails.mjs";
import { toBlueprintVerification } from "../core/blueprint-contract.mjs";
import { adaptDataLayerRecordsToLegalSources } from "../../data-layer/core/status-adapter.mjs";
import { deriveInterviewState } from "../interview/intake-interview-machine.mjs";
import { analyzePublicSentimentRisk } from "../analysis/public-sentiment-risk.mjs";
import {
  createVoiceSession, processVoiceTranscript, handleVoiceBargeIn, closeVoiceSession, getVoiceSessionSummary, markVoiceReplyFinished,
} from "../voice/voice-session-controller.mjs";
import { validateEvidencePipelineBatch, hasEvidencePipelinePayload } from "./evidence-pipeline.mjs";

export const ROUTER_ROUTES = Object.freeze({
  intake: { route: "intake", path: "/api/legal/intake", engines: ["03-fact-investigation"] },
  "case-analysis": { route: "case-analysis", path: "/api/legal/case-analysis", engines: ["03-fact-investigation", "04-evidence-analysis", "05-legal-application", "06-proponent-advocacy"] },
  evidence: { route: "evidence", path: "/api/legal/evidence", engines: ["04-evidence-analysis"] },
  "opponent-analysis": { route: "opponent-analysis", path: "/api/legal/opponent-analysis", engines: ["07-opponent-advocacy"] },
  strategy: { route: "strategy", path: "/api/legal/strategy", engines: ["09-procedure-limitation-risk", "10-settlement-negotiation"] },
  documents: { route: "documents", path: "/api/legal/documents", engines: ["11-legal-documents"] },
});

/** Wave 5：公開輿論風險路由（不列入 ROUTER_ROUTES，以維持既有 6 條推理路由清單）。 */
export const SENTIMENT_ROUTE = Object.freeze({ route: "sentiment", path: "/api/legal/sentiment", engines: [] });
/** Wave 6：語音 session 路由（不列入 ROUTER_ROUTES，以維持既有 6 條推理路由清單）。 */
export const VOICE_SESSION_ROUTE = Object.freeze({ route: "voice-session", path: "/api/legal/voice-session", engines: [] });
/** 本 router 可處理的全部 route（6 條推理路由 + sentiment + voice-session）。 */
export const ROUTER_ALL_ROUTES = Object.freeze([...Object.keys(ROUTER_ROUTES), "sentiment", "voice-session"]);

export const ROUTER_ERROR_CODES = Object.freeze([
  "INVALID_ROUTE", "INVALID_INPUT", "METHOD_NOT_ALLOWED", "ADVERSE_FACT_SUPPRESSED", "CITATION_REQUIRED",
  "MISSING_LEGAL_SOURCE", "CONFIDENTIAL_IN_PUBLIC_SEARCH", "PAID_PROVIDER_FORBIDDEN", "FREE_QUOTA_EXHAUSTED", "ENGINE_EXECUTION_FAILED", "INTERNAL_ERROR",
]);

const HTTP_BY_CODE = {
  INVALID_ROUTE: 404,
  INVALID_INPUT: 400,
  METHOD_NOT_ALLOWED: 405,
  ADVERSE_FACT_SUPPRESSED: 400,
  CITATION_REQUIRED: 422,
  MISSING_LEGAL_SOURCE: 422,
  PAID_PROVIDER_FORBIDDEN: 403,
  FREE_QUOTA_EXHAUSTED: 429,
  ENGINE_EXECUTION_FAILED: 500,
  INTERNAL_ERROR: 500,
};

export const AI_DISCLOSURE = "本回覆由 AI 輔助系統產生，並非持牌律師提供之法律意見；" + NOT_LICENSED_ATTORNEY_DISCLAIMER;

const list = (v) => (Array.isArray(v) ? v : []);
const str = (v) => (typeof v === "string" ? v.trim() : "");

function normalizeRouteName(value) {
  let s = str(value);
  if (!s) return "";
  try { s = decodeURIComponent(s); } catch (_) { /* keep raw */ }
  s = s.split("?")[0].split("#")[0].replace(/\/+$/, "");
  const m = s.match(/(?:^|\/)api\/legal\/([a-z-]+)$/i);
  if (m) return m[1].toLowerCase();
  if (s.includes("/")) return ""; // 非 /api/legal/* 的路徑（例如 /functions/v1/legal-research）不視為 route
  return s.toLowerCase();
}

function routeFromUrl(url) {
  const s = str(url);
  if (!s) return { query: "", path: "" };
  const q = s.includes("?") ? s.slice(s.indexOf("?") + 1) : "";
  const params = new URLSearchParams(q);
  return { query: str(params.get("route")), path: s };
}

/**
 * 解析 route。來源優先序：request.route → query.route → url 的 ?route= → body.route →
 * request.pathname / url 路徑 → request.path。多個來源不一致時回報衝突。
 */
export function resolveRouterRoute(request = {}) {
  const body = request.body && typeof request.body === "object" ? request.body : {};
  const query = request.query && typeof request.query === "object" ? request.query : {};
  const fromUrl = routeFromUrl(request.url);
  const candidates = [
    ["route", request.route],
    ["query.route", query.route],
    ["url.route", fromUrl.query],
    ["body.route", body.route],
    ["pathname", request.pathname],
    ["url.path", fromUrl.query ? "" : fromUrl.path],
    ["path", request.path],
  ].map(([src, v]) => [src, normalizeRouteName(v)]).filter(([, v]) => v);
  if (!candidates.length) return { route: null, error: "MISSING_ROUTE", candidates: [] };
  const names = [...new Set(candidates.map(([, v]) => v))];
  if (names.length > 1) return { route: null, error: "ROUTE_CONFLICT", candidates };
  return { route: names[0], source: candidates[0][0], candidates };
}

function err(status, route, code, message, details, context) {
  return {
    status,
    body: {
      ok: false,
      route: route || null,
      jurisdiction: "TW",
      data: null,
      sources: [],
      verification_status: "PENDING",
      execution_status: "STRUCTURAL_OFFLINE",
      requires_human_review: true,
      ai_disclosure: AI_DISCLOSURE,
      generated_at: nowIso(context),
      ai_reasoning_performed: false,
      not_licensed_attorney_disclaimer: NOT_LICENSED_ATTORNEY_DISCLAIMER,
      error: { code, message, details: details || {}, paid_fallback_attempted: false },
    },
  };
}

function nowIso(context) {
  const n = context && context.now;
  if (typeof n === "string" && n) return n;
  if (n instanceof Date) return n.toISOString();
  return new Date().toISOString();
}

function parseBody(body) {
  if (typeof body === "string") {
    try { return { body: JSON.parse(body) }; } catch (_) { return { error: "JSON body 無法解析" }; }
  }
  if (body === undefined || body === null) return { body: {} };
  if (typeof body !== "object" || Array.isArray(body)) return { error: "body 必須是 JSON 物件" };
  return { body };
}

function evidenceToCaseEvidence(body) {
  const out = [];
  for (const d of list(body.documents)) {
    if (!d || typeof d !== "object") continue;
    out.push({ id: str(d.id) || str(d.document_id) || "doc-" + (out.length + 1), description: str(d.name) || str(d.title) || str(d.filename) || str(d.text).slice(0, 200) || "上傳文件（未命名）" });
  }
  for (const p of list(body.pages)) {
    if (!p || typeof p !== "object") continue;
    out.push({ id: "page-" + (p.page_number ?? p.page ?? out.length + 1), description: str(p.text).slice(0, 200) || "頁面文字（空白）" });
  }
  return out;
}

/** 將 Bot 04 payload 或 Bot 03 { case } 格式整理成 LegalCaseInput。 */
export function buildCaseFromBody(route, body) {
  let c;
  if (body.case && typeof body.case === "object" && !Array.isArray(body.case)) {
    c = { ...body.case };
    // Wave 21：相容 Bot 04 前台送出的 case.summary；只有 case.case_summary 省略或空白時才採用 case.summary。
    if (!str(c.case_summary) && str(c.summary)) c.case_summary = str(c.summary);
  } else {
    c = {};
    for (const k of ["case_id", "jurisdiction", "client_role", "case_summary", "facts", "claims", "evidence", "opponent_arguments", "goals", "key_dates", "legal_issues", "requested_document_type", "knowledge_context", "privacy_context", "legal_sources", "suppress_adverse_facts"]) {
      if (body[k] !== undefined) c[k] = body[k];
    }
    if (!str(c.case_summary)) {
      const msg = str(body.message) || str(body.query) || str(body.statement) || str(body.summary);
      if (msg) c.case_summary = msg;
    }
    if (route === "evidence" && !list(c.evidence).length) {
      const ev = evidenceToCaseEvidence(body);
      if (ev.length) c.evidence = ev;
      if (!str(c.case_summary)) c.case_summary = "證據分析請求（由上傳文件與頁面文字整理）";
    }
    if (route === "intake" && body.context && typeof body.context === "object" && !Array.isArray(body.context)) {
      for (const k of ["facts", "claims", "evidence", "client_role", "key_dates"]) if (c[k] === undefined && body.context[k] !== undefined) c[k] = body.context[k];
    }
  }
  if (c.case_id === null) delete c.case_id;
  if (!str(c.jurisdiction) && str(body.jurisdiction)) c.jurisdiction = str(body.jurisdiction);
  if (str(body.as_of_date)) c.knowledge_context = { ...(c.knowledge_context || {}), as_of_date: str(body.as_of_date) };
  const opts = body.options && typeof body.options === "object" ? body.options : {};
  if (opts.document_type && !c.requested_document_type) c.requested_document_type = opts.document_type;
  if (body.document_type && !c.requested_document_type) c.requested_document_type = body.document_type;
  if (Array.isArray(c.legal_sources)) c.legal_sources = adaptDataLayerRecordsToLegalSources(c.legal_sources).map((s, i) => ({ ...c.legal_sources[i], ...s }));
  return c;
}

function sourcesOf(results) {
  const out = [];
  const seen = new Set();
  for (const s of results.flatMap((r) => list(r.legal_sources))) {
    const k = s.source_id + "|" + (s.record_id || "");
    if (seen.has(k)) continue;
    seen.add(k);
    out.push({
      record_id: s.record_id || null,
      source_id: s.source_id,
      version_label: s.version_label || null,
      source_url: s.source_url || null,
      content_sha256: s.content_sha256 || s.sha256 || null,
      verification_status: toBlueprintVerification(s.verification_status),
    });
  }
  return out;
}

async function runEngines(ids, caseInput, ctx) {
  const results = [];
  for (const id of ids) results.push(await ENGINES[id].run(caseInput, ctx));
  return results;
}

/**
 * @param {object} request { method?, route?, query?, url?, pathname?, path?, body? }
 * @param {object} [context] { modelAdapter?, now?, knowledgeDispatcher? }
 * @returns {Promise<{ status: number, body: object }>}
 */
export async function handleLegalRouterRequest(request = {}, context = {}) {
  try {
    const req = request && typeof request === "object" ? request : {};
    const method = str(req.method).toUpperCase() || "POST";
    const resolved = resolveRouterRoute(req);
    if (!resolved.route) {
      return err(resolved.error === "ROUTE_CONFLICT" ? 400 : 404, null, "INVALID_ROUTE", resolved.error === "ROUTE_CONFLICT" ? "route 來源不一致" : "缺少 route 參數", { reason: resolved.error, candidates: resolved.candidates }, context);
    }
    const def = resolved.route === "sentiment" ? SENTIMENT_ROUTE : resolved.route === "voice-session" ? VOICE_SESSION_ROUTE : ROUTER_ROUTES[resolved.route];
    if (!def) return err(404, resolved.route, "INVALID_ROUTE", "未知或不屬於推理模組的 route", { route: resolved.route, supported: [...ROUTER_ALL_ROUTES] }, context);
    if (method !== "POST") return err(405, def.route, "METHOD_NOT_ALLOWED", "推理路由只接受 POST", { method }, context);

    const parsed = parseBody(req.body);
    if (parsed.error) return err(400, def.route, "INVALID_INPUT", parsed.error, {}, context);
    const body = parsed.body;
    const route = def.route;

    if (route === "sentiment") return handleSentiment(req, body, context);
    if (route === "voice-session") return handleVoiceSession(body, context);

    const intakeHasSession = route === "intake" && body.interview_session && typeof body.interview_session === "object";
    if (route === "intake" && !intakeHasSession && !(body.case && typeof body.case === "object") && !str(body.message) && !str(body.case_summary)) {
      return err(400, route, "INVALID_INPUT", "intake 需要 message 或 case", { required_any_of: ["message", "case"] }, context);
    }
    const evidencePipelineRequested = route === "evidence" && hasEvidencePipelinePayload(body);
    const evidenceHasLegacyInput = (body.case && typeof body.case === "object") || Array.isArray(body.documents) || Array.isArray(body.pages) || Array.isArray(body.evidence);
    if (route === "evidence" && !evidencePipelineRequested && !evidenceHasLegacyInput) {
      return err(400, route, "INVALID_INPUT", "evidence 需要 documents、pages、evidence 或 case", { required_any_of: ["documents", "pages", "evidence", "case"] }, context);
    }

    let pipeline = null;
    if (evidencePipelineRequested) {
      pipeline = validateEvidencePipelineBatch(body);
      if (!pipeline.ok) {
        const res = err(422, route, "INVALID_INPUT", "證據階段轉換被拒絕", { rejected_transitions: pipeline.rejected_transitions.map((r) => ({ evidence_item_id: r.evidence_item_id, to: r.to, code: r.error.code, message: r.error.message })) }, context);
        res.body.error.pipeline_error_codes = [...new Set(pipeline.rejected_transitions.map((r) => r.error.code))];
        res.body.data = { evidence_pipeline: pipeline, manual_proofreading_checklist: pipeline.manual_proofreading_checklist };
        res.body.verification_status = "REJECTED";
        return res;
      }
      if (!evidenceHasLegacyInput) return evidencePipelineOnlyResponse(body, pipeline, context);
    }

    let caseInput = buildCaseFromBody(route, body);
    if (route === "intake") {
      // Wave 5：多輪訪談欄位可由 body 頂層或 body.case 帶入。
      for (const k of ["interview_session", "interview_answers", "case_category", "interview_mode"]) {
        if (body[k] !== undefined && caseInput[k] === undefined) caseInput = { ...caseInput, [k]: body[k] };
      }
      if (!str(caseInput.case_summary) && intakeHasSession) {
        const priorCase = body.interview_session.case && typeof body.interview_session.case === "object" ? body.interview_session.case : {};
        caseInput = { ...caseInput, case_summary: str(priorCase.case_summary) || "多輪訪談延續（未提供新的案件摘要）" };
      }
    }
    if (!str(caseInput.case_summary)) return err(400, route, "INVALID_INPUT", "請求必須包含 case.case_summary 或 message", {}, context);
    if (caseInput.suppress_adverse_facts === true) return err(400, route, "ADVERSE_FACT_SUPPRESSED", "不利事實不得隱藏", {}, context);

    const adapter = context.modelAdapter || createOfflineAdapter();
    const ctx = { ...context, modelAdapter: adapter };
    const mode = adapter.verificationMode || "STRUCTURAL_OFFLINE";
    const baseExec = mode === "STRUCTURAL_OFFLINE" ? "STRUCTURAL_OFFLINE" : "RULE_ONLY";
    const options = body.options && typeof body.options === "object" ? body.options : {};

    let results = [];
    let data = {};
    let debate = null;
    let adverse = [];

    if (route === "intake") {
      const master = await runMasterBrain({ case: caseInput, options: { run_all_engines: false, run_debate: false } }, ctx);
      results = [await ENGINES["03-fact-investigation"].run(caseInput, ctx)];
      if (results[0].error) return engineError(route, results[0].error, context);
      const interview = deriveInterviewState(caseInput);
      data = {
        accepted: true,
        normalized_case: caseInput,
        intake: results[0],
        proactive_follow_up_questions: master.proactive_follow_up_questions || [],
        interview_session: interview.session,
        interview_summary: interview.summary,
        interview_stage: interview.session.stage,
        next_questions: interview.session.current_questions,
      };
      adverse = list(results[0].adverse_facts);
    } else if ((route === "opponent-analysis" || route === "strategy") && options.skip_debate !== true) {
      results = await runEngines(def.engines, caseInput, ctx);
      const failed = results.find((r) => r.error);
      if (failed) return engineError(route, failed.error, context);
      debate = await runSixRoundDebate(caseInput, ctx);
      if (debate.error) return engineError(route, debate.error, context);
      data = route === "opponent-analysis"
        ? { engine_results: results, opponent_round: debate.rounds[1], judge_review_round: debate.rounds[2], debate }
        : { engine_results: results, strategy_round: debate.rounds[4], final_report: debate.final_report, debate };
      adverse = list(debate.adverse_facts);
    } else {
      results = await runEngines(def.engines, caseInput, ctx);
      const failed = results.find((r) => r.error);
      if (failed) return engineError(route, failed.error, context);
      data = { engine_results: results };
      if (pipeline) {
        data.evidence_pipeline = pipeline;
        data.manual_proofreading_checklist = pipeline.manual_proofreading_checklist;
      }
      if (route === "documents") {
        data.document = results[0].output.document;
        data.citation_consistency_check = results[0].output.citation_consistency_check;
      }
      adverse = results.flatMap((r) => list(r.adverse_facts));
    }

    const execution = results.some((r) => r.execution_status === "MODEL_AVAILABLE") ? "MODEL_AVAILABLE" : baseExec;
    const sources = sourcesOf(results);
    const verification = sources.some((s) => s.verification_status === "REJECTED") ? "REJECTED" : "NOT VERIFIED";
    return {
      status: 200,
      body: {
        ok: true,
        route,
        jurisdiction: str(caseInput.jurisdiction) || "TW",
        data,
        sources,
        verification_status: verification,
        execution_status: execution,
        uncertainties: results.flatMap((r) => list(r.uncertainties)),
        requires_human_review: true,
        ai_disclosure: AI_DISCLOSURE,
        generated_at: nowIso(context),
        ai_reasoning_performed: execution === "MODEL_AVAILABLE",
        adverse_facts: adverse,
        not_licensed_attorney_disclaimer: NOT_LICENSED_ATTORNEY_DISCLAIMER,
        engines: [...def.engines],
        network_calls_performed: 0,
        paid_api_calls_performed: 0,
      },
    };
  } catch (e) {
    return err(500, null, "INTERNAL_ERROR", "路由處理發生未預期錯誤", { message: String((e && e.message) || e) }, context);
  }
}

function engineError(route, error, context) {
  const code = (error && error.code) || "ENGINE_EXECUTION_FAILED";
  const status = HTTP_BY_CODE[code] || (code === "INVALID_INPUT" ? 400 : 500);
  const res = err(status, route, code, (error && error.message) || "引擎執行失敗", (error && error.details) || {}, context);
  if (code === "FREE_QUOTA_EXHAUSTED") res.body.execution_status = "MODEL_UNAVAILABLE";
  return res;
}

export const handleLegalRoute = handleLegalRouterRequest;

/** /api/legal/sentiment：只接受事先整理的公開摘要，先做個資／案號阻擋，再做純規則風險分析。 */
function handleSentiment(req, body, context) {
  const hasItems = Array.isArray(body.public_items) || Array.isArray(body.items);
  const hasSummary = typeof body.sentiment_summary === "string" && body.sentiment_summary.trim();
  if (!hasItems && !hasSummary) {
    return err(400, "sentiment", "INVALID_INPUT", "sentiment 需要 public_items 或 sentiment_summary（事先整理的公開摘要）", { required_any_of: ["public_items", "sentiment_summary"] }, context);
  }
  const query = req.query && typeof req.query === "object" ? req.query : {};
  const analysis = analyzePublicSentimentRisk(body, {
    caseContext: body.case_context && typeof body.case_context === "object" ? body.case_context : {},
    includeSanitizedSummary: body.include_sanitized_summary === true || query.include_sanitized_summary === "true",
  });
  const blocked = analysis.pii_blocked === true;
  return {
    status: blocked ? 422 : 200,
    body: {
      ok: !blocked,
      route: "sentiment",
      jurisdiction: str(body.jurisdiction) || "TW",
      data: analysis,
      sources: [],
      verification_status: analysis.verification_status,
      execution_status: "RULE_ONLY",
      uncertainties: [],
      requires_human_review: true,
      ai_disclosure: AI_DISCLOSURE,
      generated_at: nowIso(context),
      ai_reasoning_performed: false,
      public_opinion_is_not_court_fact: true,
      not_licensed_attorney_disclaimer: NOT_LICENSED_ATTORNEY_DISCLAIMER,
      engines: [],
      network_calls_performed: 0,
      paid_api_calls_performed: 0,
      ...(blocked ? { error: { code: "CONFIDENTIAL_IN_PUBLIC_SEARCH", message: "公開輿論輸入含個資、當事人姓名或案號，已拒絕分析", details: { detected_types: analysis.privacy.detected_types }, paid_fallback_attempted: false } } : {}),
    },
  };
}

function voiceEnvelope(status, data, context, extra = {}) {
  return {
    status,
    body: {
      ok: status < 400,
      route: "voice-session",
      jurisdiction: "TW",
      data,
      sources: [],
      verification_status: "NOT VERIFIED",
      execution_status: "RULE_ONLY",
      requires_human_review: true,
      ai_disclosure: AI_DISCLOSURE,
      generated_at: nowIso(context),
      ai_reasoning_performed: false,
      not_licensed_attorney_disclaimer: NOT_LICENSED_ATTORNEY_DISCLAIMER,
      network_calls_performed: 0,
      paid_api_calls_performed: 0,
      ...extra,
    },
  };
}

const VOICE_ACTION_ALIASES = Object.freeze({
  start: "start", transcript: "transcript", user_text: "transcript", barge_in: "barge_in", interrupt: "barge_in",
  close: "close", end: "close", summary: "summary", reply_finished: "reply_finished",
});

/**
 * /api/legal/voice-session：純邏輯語音 session 控制。
 * action：start | transcript | barge_in | close（相容 Bot 04 的 user_text | interrupt | end）。
 * audio_chunk 不在此轉寫（本模組不做語音辨識），需要前端或掛載端先提供 transcript。
 */
function handleVoiceSession(body, context) {
  const rawAction = str(body.action) || (body.voice_session && typeof body.voice_session === "object" ? "transcript" : str(body.transcript) ? "transcript" : "start");
  if (rawAction === "audio_chunk") {
    return err(400, "voice-session", "INVALID_INPUT", "audio_chunk 需先轉寫為 transcript；本模組不做語音辨識", { supported_actions: [...Object.keys(VOICE_ACTION_ALIASES)] }, context);
  }
  const action = VOICE_ACTION_ALIASES[rawAction];
  if (!action) return err(400, "voice-session", "INVALID_INPUT", "未知的 voice-session action", { action: rawAction, supported_actions: [...Object.keys(VOICE_ACTION_ALIASES)] }, context);
  const prior = body.voice_session && typeof body.voice_session === "object" ? body.voice_session : null;
  if (action !== "start" && !prior) return err(400, "voice-session", "INVALID_INPUT", "此 action 需要帶回 voice_session", { action }, context);
  let session;
  if (action === "start") {
    const ctx = body.context && typeof body.context === "object" ? body.context : {};
    session = createVoiceSession({ session_id: body.session_id, case_id: body.case_id, case_category: body.case_category || ctx.case_category, initial_statement: body.initial_statement, interview_session: body.interview_session });
    if (str(body.transcript)) session = processVoiceTranscript(session, body.transcript);
  } else if (action === "transcript") {
    session = processVoiceTranscript(prior, { transcript: body.transcript, ...(body.answers !== undefined ? { answers: body.answers } : {}) });
  } else if (action === "barge_in") {
    const info = {};
    if (Number.isInteger(body.char_offset)) info.char_offset = body.char_offset;
    if (Number.isInteger(body.segment_index)) info.segment_index = body.segment_index;
    if (str(body.transcript)) info.transcript = body.transcript;
    session = handleVoiceBargeIn(prior, info);
  } else if (action === "reply_finished") {
    session = markVoiceReplyFinished(prior);
  } else if (action === "close") {
    session = closeVoiceSession(prior);
  } else {
    session = prior;
  }
  const summary = getVoiceSessionSummary(session);
  const data = {
    action,
    voice_session: session,
    voice_session_summary: summary,
    state: session.state,
    tts_text: session.active_reply ? session.active_reply.tts_text : null,
    tts_segments: session.active_reply ? session.active_reply.tts_segments : [],
    interruption: action === "barge_in" ? session.last_interruption || null : null,
    interview_session: session.interview_session,
    interview_stage: summary.interview_stage,
    next_questions: summary.next_questions,
    spoken_disclaimer: summary.spoken_disclaimer,
    external_calls: 0,
    error: session.last_error || null,
  };
  return voiceEnvelope(200, data, context);
}

function evidencePipelineOnlyResponse(body, pipeline, context) {
  return {
    status: 200,
    body: {
      ok: true,
      route: "evidence",
      jurisdiction: str(body.jurisdiction) || "TW",
      data: { evidence_pipeline: pipeline, manual_proofreading_checklist: pipeline.manual_proofreading_checklist },
      sources: [],
      verification_status: "NOT VERIFIED",
      execution_status: "RULE_ONLY",
      uncertainties: [],
      requires_human_review: true,
      ai_disclosure: AI_DISCLOSURE,
      generated_at: nowIso(context),
      ai_reasoning_performed: false,
      adverse_facts: [],
      not_licensed_attorney_disclaimer: NOT_LICENSED_ATTORNEY_DISCLAIMER,
      engines: [],
      network_calls_performed: 0,
      paid_api_calls_performed: 0,
    },
  };
}

/** Wave 7：Bot 02 資料層委派路由（推理層不自行查詢資料庫或外部服務）。 */
export const DATA_LAYER_DELEGATED_ROUTES = Object.freeze({
  statutes: Object.freeze({
    route: "statutes", path: "/api/legal/statutes", methods: ["GET", "POST"], owner: "Bot 02", engines: ["01-legal-retrieval"],
    purpose: "法規與歷史版本查詢、版本比較",
    input_contract: { any_of: ["query", "law_name", "article", "source_id", "record_id"], optional: ["as_of_date", "compare_versions", "jurisdiction"] },
    output_contract: { data: ["records（標準 20 欄紀錄）", "applicable_version", "version_comparison"], sources: "標準 20 欄紀錄", verification_status: "CONFIRMED / NOT VERIFIED / REQUIRES REVIEW / REJECTED / PENDING" },
  }),
  judgments: Object.freeze({
    route: "judgments", path: "/api/legal/judgments", methods: ["GET", "POST"], owner: "Bot 02", engines: ["02-precedent-analysis"],
    purpose: "判決與司法見解查詢（司法院來源目前 BLOCKED）",
    input_contract: { any_of: ["query", "case_number", "court", "record_id"], optional: ["as_of_date", "jurisdiction"] },
    output_contract: { data: ["records（標準 20 欄紀錄）"], sources: "標準 20 欄紀錄", verification_status: "來源未開放時為 BLOCKED 或 NOT VERIFIED" },
  }),
  research: Object.freeze({
    route: "research", path: "/api/legal/research", methods: ["GET", "POST"], owner: "Bot 02", engines: ["01-legal-retrieval"],
    purpose: "法律即時檢索（最新修法、公告、解釋）",
    input_contract: { any_of: ["query"], optional: ["as_of_date", "jurisdiction", "case_id"] },
    output_contract: { data: ["results"], sources: "標準 20 欄紀錄", verification_status: "NOT VERIFIED（除非資料層已查證）" },
  }),
});

export const REASONING_ROUTES_8 = Object.freeze([...ROUTER_ALL_ROUTES]);

/** 11 條統一 /api/legal/* 路由：8 條推理路由 + 3 條 Bot 02 資料層委派路由。 */
export const UNIFIED_LEGAL_API_ROUTES_11 = Object.freeze([
  ...Object.keys(ROUTER_ROUTES), "sentiment", "voice-session", "statutes", "judgments", "research",
].map((route) => {
  const d = DATA_LAYER_DELEGATED_ROUTES[route];
  if (d) return Object.freeze({ route, path: d.path, owner: "Bot 02", delegated: true });
  const r = ROUTER_ROUTES[route] || (route === "sentiment" ? SENTIMENT_ROUTE : VOICE_SESSION_ROUTE);
  return Object.freeze({ route, path: r.path, owner: "Bot 03", delegated: false });
}));

function unifiedEnvelope(route, status, data, context, extra = {}) {
  return {
    status,
    body: {
      ok: status < 400,
      route,
      jurisdiction: "TW",
      data,
      sources: [],
      verification_status: status < 400 ? "NOT VERIFIED" : "PENDING",
      execution_status: "STRUCTURAL_OFFLINE",
      requires_human_review: true,
      ai_disclosure: AI_DISCLOSURE,
      generated_at: nowIso(context),
      ai_reasoning_performed: false,
      not_licensed_attorney_disclaimer: NOT_LICENSED_ATTORNEY_DISCLAIMER,
      network_calls_performed: 0,
      paid_api_calls_performed: 0,
      ...extra,
    },
  };
}

/**
 * 11 條統一路由入口。
 * 8 條推理路由交給 handleLegalRouterRequest；3 條資料層路由：
 * - 注入 options.dataLayerDelegates[route]（或 context.dataLayerDelegates[route]）時，檢查基本請求格式後呼叫委派函式，並包成 Bot 01 統一回應。
 * - 未注入時回 HTTP 501、錯誤碼 DELEGATED_TO_DATA_LAYER，註明 owner: "Bot 02" 與預期輸入／輸出契約，0 次網路呼叫。
 */
export async function handleLegalApiRoute(request = {}, context = {}) {
  const req = request && typeof request === "object" ? request : {};
  const resolved = resolveRouterRoute(req);
  if (!resolved.route || !DATA_LAYER_DELEGATED_ROUTES[resolved.route]) {
    if (resolved.route && !ROUTER_ALL_ROUTES.includes(resolved.route)) {
      return err(404, resolved.route, "INVALID_ROUTE", "未知或不屬於統一 API 的 route", { route: resolved.route, supported: UNIFIED_LEGAL_API_ROUTES_11.map((r) => r.route) }, context);
    }
    return handleLegalRouterRequest(req, context);
  }
  const def = DATA_LAYER_DELEGATED_ROUTES[resolved.route];
  try {
    const method = str(req.method).toUpperCase() || "POST";
    if (!def.methods.includes(method)) return err(405, def.route, "METHOD_NOT_ALLOWED", "此 route 只接受 " + def.methods.join("/"), { method }, context);
    const parsed = parseBody(req.body);
    if (parsed.error) return err(400, def.route, "INVALID_INPUT", parsed.error, {}, context);
    const body = parsed.body;
    const options = req.options && typeof req.options === "object" ? req.options : {};
    const delegates = (options.dataLayerDelegates && typeof options.dataLayerDelegates === "object" ? options.dataLayerDelegates : null)
      || (context.dataLayerDelegates && typeof context.dataLayerDelegates === "object" ? context.dataLayerDelegates : {});
    const delegate = delegates[def.route];
    if (typeof delegate !== "function") {
      const res = err(501, def.route, "DELEGATED_TO_DATA_LAYER", "此 route 由 Bot 02 資料層負責，尚未注入資料層委派函式", {
        owner: "Bot 02", route: def.route, path: def.path, purpose: def.purpose,
        input_contract: def.input_contract, output_contract: def.output_contract,
        injection: "options.dataLayerDelegates." + def.route,
      }, context);
      res.body.error.owner = "Bot 02";
      res.body.network_calls_performed = 0;
      res.body.paid_api_calls_performed = 0;
      return res;
    }
    const query = req.query && typeof req.query === "object" ? req.query : {};
    const merged = { ...query, ...body };
    if (!def.input_contract.any_of.some((k) => merged[k] !== undefined && merged[k] !== null && merged[k] !== "")) {
      return err(400, def.route, "INVALID_INPUT", def.route + " 需要 " + def.input_contract.any_of.join("、") + " 其中之一", { required_any_of: def.input_contract.any_of }, context);
    }
    const out = await delegate({ route: def.route, method, body, query, request: req });
    const o = out && typeof out === "object" ? out : { data: out ?? null };
    const status = Number.isInteger(o.status) && o.status >= 100 ? o.status : 200;
    const res = unifiedEnvelope(def.route, status, o.data !== undefined ? o.data : o, context, {
      sources: list(o.sources),
      verification_status: str(o.verification_status) || (status < 400 ? "NOT VERIFIED" : "PENDING"),
      execution_status: str(o.execution_status) || "STRUCTURAL_OFFLINE",
      jurisdiction: str(o.jurisdiction) || str(merged.jurisdiction) || "TW",
      delegated_to: "Bot 02",
    });
    if (status >= 400 && o.error) res.body.error = o.error;
    return res;
  } catch (e) {
    return err(500, def.route, "INTERNAL_ERROR", "資料層委派函式執行失敗", { message: String((e && e.message) || e), owner: "Bot 02" }, context);
  }
}

// Wave 21：選擇性啟用的免費層模型路徑（預設關閉；詳見 runtime/free-tier-route-enrichment.mjs）。
export { applyOptInFreeTierModel, isFreeTierOptIn, FREE_TIER_PROVIDER_ORDER } from "../runtime/free-tier-route-enrichment.mjs";
