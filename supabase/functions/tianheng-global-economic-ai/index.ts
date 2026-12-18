import { ENGINES } from "./engine-manifest.mjs";

const ALLOWED_ORIGIN = "https://m9wmtcb782-arch.github.io";
const MODEL_API = "https://generativelanguage.googleapis.com/v1beta/models/";
const MAX_QUESTION_CHARS = 2000;
const MAX_EVIDENCE_ITEMS = 40;
const MAX_EVIDENCE_CHARS = 12000;
const MAX_OUTPUT_TOKENS = 450;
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

function systemPrompt(engine: { id: string; name: string; mission: string }): string {
  return [
    `你是天衡全球經濟 AI 的「${engine.name}」（${engine.id}）。`,
    `任務：${engine.mission}`,
    "只使用使用者提供的證據與明確標示的一般知識；不得虛構數據、來源、事件或引文。",
    "區分觀測事實、推論、假設與建議；事實須附 evidence_ids，沒有證據就明確寫資料不足。",
    "不得把相關性說成因果，不得把風險線索說成違法、舞弊或貪瀆結論。",
    "指出資料期間、幣別、單位、統計口徑、修訂與缺漏的限制。",
    "提供可被反駁的推理鏈、至少一個替代解釋，以及需要補充的資料。",
    "輸出繁體中文 JSON，不要輸出 Markdown 圍欄。",
    "JSON 欄位：status（CONFIRMED／NOT VERIFIED／REQUIRES_TEST／BLOCKED）、question_understood、findings（陣列，每項含 claim、reasoning、evidence_ids、confidence_label）、assumptions、counter_explanations、limitations、missing_data、next_steps。confidence_label 只能用 HIGH／MEDIUM／LOW，不得輸出未經校準的機率。"
  ].join("\n");
}

async function runEngine(engine: typeof ENGINES[number], question: string, evidence: unknown, model: string, apiKey: string, priorOutputs: unknown[] = []) {
  const prompt = engine.id === "GE12"
    ? { question, evidence, prior_engine_outputs: priorOutputs }
    : { question, evidence };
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
    // Never retry or switch providers: avoid hidden cost and duplicate calls.
    return { engine_id: engine.id, engine_name: engine.name, status: "BLOCKED", error: "MODEL_HTTP_" + response.status };
  }
  const data = await response.json();
  const output = extractText(data);
  if (!output) return { engine_id: engine.id, engine_name: engine.name, status: "NOT VERIFIED", error: "EMPTY_MODEL_RESPONSE" };
  let parsed: unknown;
  try { parsed = JSON.parse(output); }
  catch { return { engine_id: engine.id, engine_name: engine.name, status: "REQUIRES_TEST", raw_output: output.slice(0, 6000), error: "MODEL_OUTPUT_NOT_JSON" }; }
  return { engine_id: engine.id, engine_name: engine.name, status: "REQUIRES_TEST", result: parsed };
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

  // Platform verify_jwt=true is mandatory. No anonymous endpoint and no service-role access.
  const authorization = req.headers.get("authorization") || "";
  if (!/^Bearer\s+\S+/i.test(authorization)) return reply({ status: "BLOCKED", error: "AUTH_REQUIRED" }, 401);

  // Fail closed until the operator independently verifies Gemini Free Tier and disabled billing.
  const apiKey = Deno.env.get("GEMINI_API_KEY") || "";
  const model = Deno.env.get("TIANHENG_GEMINI_MODEL") || "";
  const freeConfirmed = Deno.env.get("TIANHENG_GEMINI_FREE_TIER_CONFIRMED") === "YES";
  const billingDisabled = Deno.env.get("TIANHENG_GEMINI_BILLING_DISABLED") === "YES";
  if (!MODEL_CALLS_ENABLED || !apiKey || !model || !freeConfirmed || !billingDisabled) {
    return reply({
      status: "BLOCKED",
      error: "ZERO_COST_GATE_NOT_CONFIRMED",
      required_server_secrets: [
        "GEMINI_API_KEY",
        "TIANHENG_GEMINI_MODEL",
        "TIANHENG_GEMINI_FREE_TIER_CONFIRMED=YES",
        "TIANHENG_GEMINI_BILLING_DISABLED=YES"
      ],
      model_calls_made: 0,
      paid_fallback: false
    }, 503);
  }

  const now = Date.now();
  if (now - lastAcceptedAt < COOLDOWN_MS) {
    return reply({ status: "BLOCKED", error: "COOLDOWN_ACTIVE", model_calls_made: 0 }, 429);
  }

  let body: unknown;
  try { body = await req.json(); }
  catch { return reply({ status: "BLOCKED", error: "INVALID_JSON" }, 400); }
  if (!isRecord(body)) return reply({ status: "BLOCKED", error: "INVALID_BODY" }, 400);

  const question = safeString(body.question, MAX_QUESTION_CHARS);
  const evidence = Array.isArray(body.evidence) ? body.evidence.slice(0, MAX_EVIDENCE_ITEMS) : [];
  if (!question) return reply({ status: "BLOCKED", error: "QUESTION_REQUIRED" }, 400);
  if (new TextEncoder().encode(JSON.stringify(evidence)).length > MAX_EVIDENCE_CHARS) {
    return reply({ status: "BLOCKED", error: "EVIDENCE_TOO_LARGE" }, 413);
  }
  lastAcceptedAt = now;

  const outputs: unknown[] = [];
  let modelCallsAttempted = 0;
  for (const engine of ENGINES.slice(0, 11)) {
    modelCallsAttempted++;
    const result = await runEngine(engine, question, evidence, model, apiKey);
    outputs.push(result);
    if ((result as any).status === "BLOCKED" || !(result as any).result) break;
  }
  if (outputs.length === 11 && outputs.every((item: any) => !!item?.result)) {
    modelCallsAttempted++;
    outputs.push(await runEngine(ENGINES[11], question, evidence, model, apiKey, outputs));
  } else {
    outputs.push({ engine_id: "GE12", engine_name: ENGINES[11].name, status: "BLOCKED", error: "NOT_RUN_BECAUSE_PRIOR_ENGINES_INCOMPLETE" });
  }
  while (outputs.length < 12) {
    const next = ENGINES[outputs.length];
    outputs.push({ engine_id: next.id, engine_name: next.name, status: "BLOCKED", error: "NOT_RUN_AFTER_PREVIOUS_ENGINE_FAILURE" });
  }

  const completed = outputs.filter((item: any) => item?.result).length;
  return reply({
    status: completed === 12 ? "REQUIRES_TEST" : "NOT VERIFIED",
    provider: "gemini",
    model,
    engines_total: 12,
    engines_with_parsed_output: completed,
    model_calls_attempted: modelCallsAttempted,
    paid_fallback: false,
    results: outputs,
    warning: "模型輸出尚未經外部事實查核；不得視為已驗證經濟資料或正式審計結論。"
  });
});
