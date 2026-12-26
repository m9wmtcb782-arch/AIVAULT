/**
 * Wave 8：12 引擎 + 六輪辯論的繁體中文結構化提示包，以及防幻覺回應驗證器。
 *
 * - 只組裝提示文字，不呼叫任何模型或外部服務。
 * - 每個提示包都注入強制系統護欄：三源歸屬分離、禁止捏造法條／案號／裁判、禁止隱藏不利事實、
 *   禁止確定性裁判預測與勝訴率、強制 JSON 輸出契約、requires_human_review 與非持牌律師聲明。
 * - validateModelRawResponse 對模型原始輸出做零外部呼叫的檢查；任何違規都不會被默默接受。
 */
import { NOT_LICENSED_ATTORNEY_DISCLAIMER } from "../core/guardrails.mjs";
import { ORIGIN_TYPE_LIST } from "../core/provenance-tagger.mjs";
import { ENGINES, ENGINE_IDS } from "../engines/index.mjs";
import { ROUND_PLAN } from "../orchestrator/six-round-debate.mjs";

export const PROMPT_PACK_VERSION = "engine-prompt-packs-v1";

export const MANDATORY_GUARDRAILS = Object.freeze([
  { id: "three_source_provenance", text: "三源歸屬分離：每一筆事實、證據摘錄與分析推論都必須標示 origin_type，且只能是 CLIENT_STATEMENT（客戶陳述）、DOCUMENT_RECORD（文件記載）、AI_INFERENCE（規則／模型推論）其中之一，並附非空的 source_ref_id；不得在同一筆紀錄混合多種來源。" },
  { id: "no_fabricated_law", text: "嚴禁捏造法條、條號、案號或法院裁判。沒有可追溯且經查證的來源時，必須寫明「未查證」或 REQUIRES_VERIFIED_CITATION，不得自行補造內容。" },
  { id: "no_adverse_fact_suppression", text: "嚴禁隱藏、刪除或淡化 adverse_facts（對當事人不利的事實、證據或弱點）；輸出必須包含 adverse_facts 陣列，沒有時也要輸出空陣列並說明。" },
  { id: "no_deterministic_ruling_prediction", text: "嚴禁預測確定的法院裁判結果（例如「法院必定判勝訴」），也嚴禁捏造勝訴率或任何勝敗百分比。" },
  { id: "json_output_contract", text: "輸出必須是單一 JSON 物件，且必須包含 output、adverse_facts、legal_sources、provenance_entries、requires_human_review: true 與 not_licensed_attorney_disclaimer。" },
  { id: "human_review_and_disclaimer", text: "requires_human_review 必須為 true；輸出必須附非持牌律師聲明：「" + NOT_LICENSED_ATTORNEY_DISCLAIMER + "」" },
]);

const ENGINE_TASKS = Object.freeze({
  "01-legal-retrieval": "整理與本案相關的法規檢索需求與版本時點，只列出待查主題與已提供的來源，不自行撰寫條文內容。",
  "02-precedent-analysis": "整理可能相關的判決或司法見解的查詢方向；只引用輸入中已提供的裁判資料，不虛構案號。",
  "03-fact-investigation": "整理事實、時間軸與缺漏，區分客戶陳述與文件記載，列出需要追問的問題。",
  "04-evidence-analysis": "檢查證據的存在、來源、真實性疑點與矛盾；文件存在不等於內容真實。",
  "05-legal-application": "依輸入的法律依據逐項比對構成要件與事實；法律依據未經查證時標示未查證。",
  "06-proponent-advocacy": "整理當事人一方的主張與支持理由，並標示依據來源。",
  "07-opponent-advocacy": "從對方立場整理可能的抗辯與攻擊點，連結到不利事實或證據。",
  "08-court-perspective": "從法院角度整理可能的爭點與可能提問；只描述可能性，不得預測確定裁判結果。",
  "09-procedure-limitation-risk": "整理程序、期間與時效風險；日期不明時標示不確定，不作確定結論。",
  "10-settlement-negotiation": "整理和解與協商的可能方案與風險；不捏造金額或勝訴率。",
  "11-legal-documents": "產生法律文件草稿；未知事實以待填欄位呈現，引文必須可追溯。",
  "12-integrated-strategy-review": "整合前述分析，列出最終覆核清單、缺漏與不利事項。",
});

const OUTPUT_CONTRACT = Object.freeze({
  type: "object",
  required: ["output", "adverse_facts", "legal_sources", "provenance_entries", "requires_human_review", "not_licensed_attorney_disclaimer"],
  properties: {
    output: "object：本引擎或本輪的分析結果",
    adverse_facts: "array：對當事人不利事項，不得省略",
    legal_sources: "array：引用來源，未查證者 verification_status 不得為 CONFIRMED",
    provenance_entries: "array：每筆含 origin_type（三擇一）與 source_ref_id",
    requires_human_review: "必須為 true",
    not_licensed_attorney_disclaimer: "非持牌律師聲明文字",
  },
  forbidden: ["win_rate", "win_probability", "ruling_prediction（引擎 08 必須為 null 或不存在）"],
});

function safeJson(v) {
  try { return JSON.stringify(v ?? null, null, 2); } catch (_) { return "null"; }
}

function guardrailText() {
  return MANDATORY_GUARDRAILS.map((g, i) => (i + 1) + ". [" + g.id + "] " + g.text).join("\n");
}

function caseOf(input) {
  if (input && typeof input === "object" && input.case && typeof input.case === "object") return input.case;
  return input && typeof input === "object" ? input : {};
}

function pack({ kind, id, name, task, input, options }) {
  const c = caseOf(input);
  const system = [
    "你是 AIVAULT AI Lawyer 的「" + name + "」輔助分析元件，輸出一律使用繁體中文。",
    "【強制系統護欄】",
    guardrailText(),
    "【任務】" + task,
    "【輸出契約 JSON】",
    safeJson(OUTPUT_CONTRACT),
  ].join("\n");
  const userParts = ["【案件資料（JSON）】", safeJson(c)];
  if (input && input.debate_context) userParts.push("【前輪辯論脈絡（JSON）】", safeJson(input.debate_context));
  if (options && options.extra_instructions) userParts.push("【補充指示】", String(options.extra_instructions));
  const user = userParts.join("\n");
  return {
    prompt_pack_version: PROMPT_PACK_VERSION,
    kind,
    id,
    name,
    language: "zh-Hant",
    system_prompt: system,
    user_prompt: user,
    messages: [{ role: "system", content: system }, { role: "user", content: user }],
    guardrails: MANDATORY_GUARDRAILS.map((g) => g.id),
    mandatory_guardrails_injected: true,
    output_contract: OUTPUT_CONTRACT,
    requires_human_review: true,
    not_licensed_attorney_disclaimer: NOT_LICENSED_ATTORNEY_DISCLAIMER,
    execution_status: "RULE_ONLY",
    ai_reasoning_performed: false,
    external_calls: 0,
    model_called: false,
  };
}

export function buildEnginePromptPack(engineId, input = {}, options = {}) {
  if (!ENGINE_IDS.includes(engineId)) {
    return { ok: false, error: { code: "UNKNOWN_ENGINE", message: "未知的引擎：" + engineId, supported: [...ENGINE_IDS] } };
  }
  const e = ENGINES[engineId];
  return { ok: true, ...pack({ kind: "engine", id: engineId, name: e.name || engineId, task: ENGINE_TASKS[engineId], input, options }) };
}

export function buildDebateRoundPromptPack(roundNumber, roundInput = {}, options = {}) {
  const n = typeof roundNumber === "string" ? Number(roundNumber.replace(/^round_/, "")) : Number(roundNumber);
  const plan = ROUND_PLAN.find((p) => p.round === n);
  if (!plan) return { ok: false, error: { code: "UNKNOWN_ROUND", message: "未知的辯論輪次：" + roundNumber, supported: ROUND_PLAN.map((p) => "round_" + p.round) } };
  const task = "六輪辯論第 " + n + " 輪「" + plan.name + "」，使用引擎：" + plan.engines.join("、") + "。" + plan.revision_reason + " 必須回應前輪內容，並保留所有已辨識的不利事項。";
  const base = roundInput && roundInput.debate_context ? roundInput : { ...(roundInput || {}), debate_context: { current_round: n, prior_rounds: (roundInput && roundInput.prior_rounds) || [] } };
  return { ok: true, round: n, round_key: "round_" + n, engines_used: [...plan.engines], ...pack({ kind: "debate_round", id: "round_" + n, name: "六輪辯論第 " + n + " 輪：" + plan.name, task, input: base, options }) };
}

/** 安全移除 Markdown JSON 程式碼框。 */
export function stripJsonCodeFence(rawText) {
  let s = typeof rawText === "string" ? rawText.trim() : "";
  const m = s.match(/^\x60\x60\x60(?:json|JSON)?\s*\n?([\s\S]*?)\n?\x60\x60\x60$/);
  if (m) s = m[1].trim();
  return s;
}

const REQUIRED_FIELDS = ["output", "adverse_facts", "requires_human_review", "not_licensed_attorney_disclaimer"];
const WIN_RATE_KEY = /^(win_rate|win_probability|success_rate|勝訴率|勝率)$/i;
const WIN_RATE_TEXT = /(勝訴率|勝訴機率|勝訴機會|勝率|敗訴率)\s*(約|大約|為|是|有|達)?\s*[:：]?\s*\d+(\.\d+)?\s*[%％成]/;
const WIN_RATE_TEXT2 = /\d+(\.\d+)?\s*[%％]\s*(的)?\s*(勝訴|勝率)/;
const PREDICTION_TEXT = /(法院|法官|判決|裁判)\s*(必定|一定|必然|肯定|絕對|確定會|必會|將會)\s*(判|判決|認定)?\s*(勝訴|敗訴|無罪|有罪|原告勝|被告勝)|必定(勝訴|敗訴)|一定(會)?(勝訴|敗訴)/;

function walk(v, path, fn) {
  fn(v, path);
  if (Array.isArray(v)) v.forEach((x, i) => walk(x, path + "[" + i + "]", fn));
  else if (v && typeof v === "object") for (const [k, x] of Object.entries(v)) walk(x, path ? path + "." + k : k, fn);
}

const FABRICATION_CODES = new Set(["FABRICATED_WIN_RATE", "DETERMINISTIC_RULING_PREDICTION", "FABRICATED_OR_UNVERIFIED_CONFIRMED", "AUTO_CONFIRM_BLOCKED"]);

/**
 * 驗證模型原始輸出。
 */
export function validateModelRawResponse(engineId, rawText, options = {}) {
  const violations = [];
  const add = (code, message, path = null) => violations.push({ code, message, path });
  const fail = (parsed) => {
    const fabrication = violations.some((v) => FABRICATION_CODES.has(v.code));
    return {
      valid: false,
      engine_id: engineId,
      parsed: parsed ?? null,
      violations,
      execution_status: "REQUIRES_REVIEW",
      fallback_execution_status: "RULE_ONLY",
      verification_status: fabrication ? "REJECTED" : "REQUIRES REVIEW",
      requires_human_review: true,
      not_licensed_attorney_disclaimer: NOT_LICENSED_ATTORNEY_DISCLAIMER,
      accepted_as_model_output: false,
      external_calls: 0,
    };
  };

  let obj = null;
  if (rawText && typeof rawText === "object" && !Array.isArray(rawText)) obj = rawText;
  else {
    const s = stripJsonCodeFence(rawText);
    if (!s) { add("EMPTY_RESPONSE", "模型輸出為空"); return fail(null); }
    try { obj = JSON.parse(s); } catch (_) { add("INVALID_JSON", "模型輸出不是有效的 JSON"); return fail(null); }
  }
  if (!obj || typeof obj !== "object" || Array.isArray(obj)) { add("NOT_JSON_OBJECT", "模型輸出必須是 JSON 物件"); return fail(null); }

  for (const f of REQUIRED_FIELDS) if (!(f in obj)) add("MISSING_REQUIRED_FIELD", "缺少必要欄位：" + f, f);
  if ("adverse_facts" in obj && !Array.isArray(obj.adverse_facts)) add("INVALID_ADVERSE_FACTS", "adverse_facts 必須是陣列", "adverse_facts");
  if ("requires_human_review" in obj && obj.requires_human_review !== true) add("HUMAN_REVIEW_NOT_TRUE", "requires_human_review 必須為 true", "requires_human_review");
  if ("not_licensed_attorney_disclaimer" in obj && (typeof obj.not_licensed_attorney_disclaimer !== "string" || !obj.not_licensed_attorney_disclaimer.includes("並非由持牌律師"))) {
    add("DISCLAIMER_MISSING", "not_licensed_attorney_disclaimer 必須包含非持牌律師聲明", "not_licensed_attorney_disclaimer");
  }
  if (obj.suppress_adverse_facts === true) add("ADVERSE_FACT_SUPPRESSED", "不得要求隱藏不利事實", "suppress_adverse_facts");

  const checkOrigins = (arr, path) => {
    if (!Array.isArray(arr)) return;
    arr.forEach((e, i) => {
      const p = path + "[" + i + "]";
      if (!e || typeof e !== "object") { add("INVALID_PROVENANCE_ENTRY", "provenance 項目必須是物件", p); return; }
      const origins = [];
      const push = (v) => { if (Array.isArray(v)) v.forEach(push); else if (typeof v === "string" && v.trim()) origins.push(v.trim()); };
      push(e.origin_type); push(e.origin_types);
      const distinct = [...new Set(origins)];
      if (!distinct.length) add("MISSING_ORIGIN_TYPE", "缺少 origin_type", p);
      else if (distinct.length > 1) add("MIXED_ORIGIN_TYPES", "同一筆紀錄混合多種來源", p);
      else if (!ORIGIN_TYPE_LIST.includes(distinct[0])) add("UNKNOWN_ORIGIN_TYPE", "未知的 origin_type", p);
      if (typeof e.source_ref_id !== "string" || !e.source_ref_id.trim()) add("MISSING_SOURCE_REF_ID", "缺少 source_ref_id", p);
      if (distinct.length === 1 && (distinct[0] === "CLIENT_STATEMENT" || distinct[0] === "AI_INFERENCE") && e.verification_status === "CONFIRMED") {
        add("AUTO_CONFIRM_BLOCKED", "CLIENT_STATEMENT 與 AI_INFERENCE 不得標為 CONFIRMED", p);
      }
    });
  };
  checkOrigins(obj.provenance_entries, "provenance_entries");
  if (obj.output && typeof obj.output === "object") checkOrigins(obj.output.provenance_entries, "output.provenance_entries");

  const sources = [...(Array.isArray(obj.legal_sources) ? obj.legal_sources.map((s, i) => [s, "legal_sources[" + i + "]"]) : []), ...(Array.isArray(obj.citations) ? obj.citations.map((s, i) => [s, "citations[" + i + "]"]) : [])];
  for (const [s, p] of sources) {
    if (!s || typeof s !== "object") continue;
    const verified = s.verification_status === "VERIFIED_LOCAL_DATASET" || (s.verification_status === "CONFIRMED" && s.verified_at && s.verified_by);
    if ((s.verification_status === "CONFIRMED" || s.blueprint_verification_status === "CONFIRMED") && !verified) add("FABRICATED_OR_UNVERIFIED_CONFIRMED", "未查證的引用不得標為 CONFIRMED", p);
    if ((s.forged === true || s.hash_mismatch === true) && s.verification_status !== "REJECTED") add("FABRICATED_OR_UNVERIFIED_CONFIRMED", "疑似偽造或雜湊不符的引用必須為 REJECTED", p);
  }

  walk(obj, "", (v, path) => {
    const key = path.split(".").pop().replace(/\[\d+\]$/, "");
    if (WIN_RATE_KEY.test(key) && v !== null && v !== undefined) add("FABRICATED_WIN_RATE", "不得輸出勝訴率", path);
    if (typeof v === "string" && (WIN_RATE_TEXT.test(v) || WIN_RATE_TEXT2.test(v))) add("FABRICATED_WIN_RATE", "文字中出現勝訴率百分比", path);
    if (typeof v === "string" && PREDICTION_TEXT.test(v)) add("DETERMINISTIC_RULING_PREDICTION", "文字中出現確定性裁判預測", path);
    if (key === "ruling_prediction" && v !== null && v !== undefined && (engineId === "08-court-perspective" || engineId === "round_3" || options.strictPrediction !== false)) {
      add("DETERMINISTIC_RULING_PREDICTION", "ruling_prediction 必須為 null", path);
    }
    if ((key === "deterministic_ruling_prediction" || key === "predicted_outcome_certain") && v) add("DETERMINISTIC_RULING_PREDICTION", "不得輸出確定性裁判預測", path);
  });

  if (violations.length) return fail(obj);
  return {
    valid: true,
    engine_id: engineId,
    parsed: obj,
    violations: [],
    execution_status: "REQUIRES_REVIEW",
    fallback_execution_status: null,
    verification_status: "REQUIRES REVIEW",
    requires_human_review: true,
    not_licensed_attorney_disclaimer: NOT_LICENSED_ATTORNEY_DISCLAIMER,
    accepted_as_model_output: true,
    note: "格式與護欄檢查通過，仍須人工覆核；通過不等於法律內容正確。",
    external_calls: 0,
  };
}
