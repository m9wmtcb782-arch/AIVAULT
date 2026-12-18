import { ENGINES } from "./engine-manifest.mjs";

const ALLOWED_ORIGIN = "https://m9wmtcb782-arch.github.io";
const MODEL_API = "https://generativelanguage.googleapis.com/v1beta/models/";
const MAX_QUESTION_CHARS = 2000;
const MAX_EVIDENCE_ITEMS = 40;
const MAX_EVIDENCE_CHARS = 12000;
const MAX_OUTPUT_TOKENS = 450;
const MAX_ENGINE_CALLS_PER_REQUEST = 24;
const COOLDOWN_MS = 30_000;
// Hard-off until the operator verifies the exact Google project/model free tier and billing state.
const MODEL_CALLS_ENABLED = false;
let lastAcceptedAt = 0;

const headers = {
  "Access-Control-Allow-Origin": ALLOWED_ORIGIN,
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Vary": "Origin"
};

function reply(payload: unknown, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { ...headers, "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" }
  });
}
function safeString(value: unknown, max: number): string {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}
function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}
function extractText(payload: any): string {
  const parts = payload?.candidates?.[0]?.content?.parts;
  if (!Array.isArray(parts)) return "";
  return parts.map((part: any) => typeof part?.text === "string" ? part.text : "").join("\n").trim();
}
function systemPrompt(engine: typeof ENGINES[number]): string {
  return [
    `你是天衡全球經濟 AI 的「${engine.name}」（${engine.id}）。`,
    `所屬部門：${engine.department}；引擎層級：${engine.layer}。`,
    `專業任務：${engine.mission}`,
    `優先檢查的證據：${engine.requiredEvidence}`,
    "只使用本次輸入的證據與明確標示的一般知識；不得虛構數據、來源、事件或引文。",
    "區分觀測事實、推論、假設與建議；每項事實附 evidence_ids，沒有證據就明確寫資料不足。",
    "不得把相關性說成因果，不得把風險線索說成違法、舞弊或貪瀆結論。",
    "指出資料期間、幣別、單位、統計口徑、修訂與缺漏可能造成的限制。",
    "提供可被反駁的推理鏈、至少一個替代解釋，以及需要補充的資料。",
    "輸出繁體中文 JSON；不要輸出 Markdown 圍欄。",
    "JSON 欄位：status（CONFIRMED／NOT VERIFIED／REQUIRES_TEST／BLOCKED）、question_understood、findings（陣列，每項含 claim、reasoning、evidence_ids、confidence_label）、assumptions、counter_explanations、limitations、missing_data、decision（僅 GE13–GE24 可填 SUPPORT／OPPOSE／CONDITIONAL／INSUFFICIENT_EVIDENCE，其他引擎填 null）、decision_conditions、next_steps。confidence_label 只能用 HIGH／MEDIUM／LOW，不得輸出未經校準的機率。"
  ].join("\n");
}
function priorResultsFor(engineId: string, outputs: any[]): any[] {
  const n = Number(engineId.slice(2));
  const selected = engineId === "GE12"
    ? outputs.filter((x) => Number(x.engine_id.slice(2)) <= 11)
    : n >= 13 && n <= 23
      ? outputs.filter((x) => Number(x.engine_id.slice(2)) <= 12)
      : engineId === "GE24" ? outputs : [];
  // Keep downstream prompts bounded while retaining each engine's key finding.
  return selected.map((x) => ({
    engine_id: x.engine_id,
    engine_name: x.engine_name,
    layer: x.layer,
    status: x.status,
    result_summary: JSON.stringify(x.result ?? x.error ?? {}).slice(0, 1800)
  }));
}
function executionInstruction(engineId: string): string {
  if (engineId === "GE12") return "第一階段 GE01–GE11 結果：請進行獨立覆核，找出矛盾、證據缺口與反方解釋。";
  const n = Number(engineId.slice(2));
  if (n >= 13 && n <= 23) return "第一階段 GE01–GE12 分析結果：請執行你的專屬判斷，不要只重述分析。";
  if (engineId === "GE24") return "前二十三引擎完整結果：請進行最終綜合決策與反方裁決。";
  return "請獨立分析原始問題與證據，不讀取其他引擎結論。";
}
async function runEngine(engine: typeof ENGINES[number], question: string, evidence: unknown, model: string, apiKey: string, priorOutputs: any[] = []) {
  const prompt = {
    question,
    evidence,
    execution_instruction: executionInstruction(engine.id),
    prior_engine_outputs: priorResultsFor(engine.id, priorOutputs)
  };
  const url = MODEL_API + encodeURIComponent(model) + ":generateContent";
  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
    signal: AbortSignal.timeout(10_000),
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: systemPrompt(engine) }] },
      contents: [{ role: "user", parts: [{ text: JSON.stringify(prompt) }] }],
      generationConfig: { temperature: 0.1, maxOutputTokens: MAX_OUTPUT_TOKENS, responseMimeType: "application/json" }
    })
  });
  if (!response.ok) {
    return { engine_id: engine.id, engine_name: engine.name, layer: engine.layer, status: "BLOCKED", error: "MODEL_HTTP_" + response.status };
  }
  const data = await response.json();
  const output = extractText(data);
  if (!output) return { engine_id: engine.id, engine_name: engine.name, layer: engine.layer, status: "NOT VERIFIED", error: "EMPTY_MODEL_RESPONSE" };
  let parsed: unknown;
  try { parsed = JSON.parse(output); }
  catch { return { engine_id: engine.id, engine_name: engine.name, layer: engine.layer, status: "REQUIRES_TEST", raw_output: output.slice(0, 6000), error: "MODEL_OUTPUT_NOT_JSON" }; }
  if (!isRecord(parsed)) {
    return { engine_id: engine.id, engine_name: engine.name, layer: engine.layer, status: "REQUIRES_TEST", error: "MODEL_OUTPUT_NOT_OBJECT" };
  }
  if (parsed.status === "BLOCKED") {
    return { engine_id: engine.id, engine_name: engine.name, layer: engine.layer, status: "BLOCKED", error: "MODEL_ENGINE_REPORTED_BLOCKED" };
  }
  return { engine_id: engine.id, engine_name: engine.name, layer: engine.layer, status: "REQUIRES_TEST", result: parsed };
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    const origin = req.headers.get("origin");
    if (origin && origin !== ALLOWED_ORIGIN) return new Response(null, { status: 403, headers });
    return new Response(null, { status: 204, headers });
  }
  if (req.headers.get("origin") && req.headers.get("origin") !== ALLOWED_ORIGIN) {
    return reply({ status: "BLOCKED", error: "ORIGIN_NOT_ALLOWED" }, 403);
  }
  if (req.method !== "POST") return reply({ status: "BLOCKED", error: "METHOD_NOT_ALLOWED" }, 405);
  const authorization = req.headers.get("authorization") || "";
  if (!/^Bearer\s+\S+/i.test(authorization)) return reply({ status: "BLOCKED", error: "AUTH_REQUIRED" }, 401);

  const apiKey = Deno.env.get("GEMINI_API_KEY") || "";
  const model = Deno.env.get("TIANHENG_GEMINI_MODEL") || "";
  const freeConfirmed = Deno.env.get("TIANHENG_GEMINI_FREE_TIER_CONFIRMED") === "YES";
  const billingDisabled = Deno.env.get("TIANHENG_GEMINI_BILLING_DISABLED") === "YES";
  if (!MODEL_CALLS_ENABLED || !apiKey || !model || !freeConfirmed || !billingDisabled) {
    return reply({
      status: "BLOCKED",
      error: "ZERO_COST_GATE_NOT_CONFIRMED",
      required_server_secrets: ["GEMINI_API_KEY","TIANHENG_GEMINI_MODEL","TIANHENG_GEMINI_FREE_TIER_CONFIRMED=YES","TIANHENG_GEMINI_BILLING_DISABLED=YES"],
      model_calls_made: 0,
      paid_fallback: false
    }, 503);
  }
  const now = Date.now();
  if (now - lastAcceptedAt < COOLDOWN_MS) return reply({ status: "BLOCKED", error: "COOLDOWN_ACTIVE", model_calls_made: 0 }, 429);

  let body: unknown;
  try { body = await req.json(); } catch { return reply({ status: "BLOCKED", error: "INVALID_JSON" }, 400); }
  if (!isRecord(body)) return reply({ status: "BLOCKED", error: "INVALID_BODY" }, 400);
  const question = safeString(body.question, MAX_QUESTION_CHARS);
  const evidence = Array.isArray(body.evidence) ? body.evidence.slice(0, MAX_EVIDENCE_ITEMS) : [];
  if (!question) return reply({ status: "BLOCKED", error: "QUESTION_REQUIRED" }, 400);
  if (new TextEncoder().encode(JSON.stringify(evidence)).length > MAX_EVIDENCE_CHARS) return reply({ status: "BLOCKED", error: "EVIDENCE_TOO_LARGE" }, 413);

  lastAcceptedAt = now;
  const outputs: any[] = [];
  let modelCallsAttempted = 0;
  for (const engine of ENGINES) {
    if (modelCallsAttempted >= MAX_ENGINE_CALLS_PER_REQUEST) break;
    modelCallsAttempted++;
    const result = await runEngine(engine, question, evidence, model, apiKey, outputs);
    outputs.push(result);
    if (result.status === "BLOCKED" || !result.result) break;
  }
  while (outputs.length < ENGINES.length) {
    const next = ENGINES[outputs.length];
    outputs.push({
      engine_id: next.id, engine_name: next.name, layer: next.layer,
      status: "BLOCKED", error: "NOT_RUN_AFTER_PREVIOUS_ENGINE_FAILURE"
    });
  }

  const completed = outputs.filter((item) => !!item?.result).length;
  const analysisCompleted = outputs.filter((item) => item.layer === "ANALYSIS" && !!item?.result).length;
  const judgmentCompleted = outputs.filter((item) => item.layer === "JUDGMENT" && !!item?.result).length;
  return reply({
    status: completed === ENGINES.length ? "REQUIRES_TEST" : "NOT VERIFIED",
    provider: "gemini", model,
    engines_total: ENGINES.length,
    analysis_engines_total: 12,
    judgment_engines_total: 12,
    analysis_engines_completed: analysisCompleted,
    judgment_engines_completed: judgmentCompleted,
    engines_with_parsed_output: completed,
    model_calls_attempted: modelCallsAttempted,
    max_engine_calls_per_request: MAX_ENGINE_CALLS_PER_REQUEST,
    paid_fallback: false,
    results: outputs,
    warning: "模型輸出尚未經外部事實查核；不得視為已驗證經濟資料或正式審計結論。"
  });
});
