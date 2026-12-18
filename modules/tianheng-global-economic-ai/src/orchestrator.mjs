import { TIANHENG_ECONOMIC_ENGINES, TIANHENG_ECONOMIC_AI_VERSION } from "./engine-manifest.mjs";

const STATUSES = new Set(["CONFIRMED","NOT VERIFIED","REQUIRES_TEST","BLOCKED"]);
const safeJson = (value) => {
  if (typeof value === "string") return JSON.parse(value);
  if (value && typeof value === "object") return value;
  throw new TypeError("模型回應不是 JSON 物件");
};
const asText = (value) => JSON.stringify(value ?? {}, null, 2);

/**
 * Adapter contract:
 * {
 *   provider, model, costStatus:"CONFIRMED_FREE", paidFallback:false,
 *   generate({systemPrompt,userPrompt,maxOutputTokens}) => Promise<string|object>
 * }
 *
 * The runtime intentionally refuses unknown/paid-capable adapters. This metadata
 * is a gate, not independent proof of a provider's billing terms; the operator
 * must verify provider terms and quotas before wiring an adapter.
 */
export async function runTianhengEconomicAI({
  question,
  context = {},
  modelAdapter,
  maxOutputTokens = 700
} = {}) {
  if (typeof question !== "string" || !question.trim()) {
    throw new TypeError("question 必須是非空字串");
  }

  const adapterReady = modelAdapter
    && typeof modelAdapter.generate === "function"
    && typeof modelAdapter.provider === "string"
    && typeof modelAdapter.model === "string"
    && modelAdapter.costStatus === "CONFIRMED_FREE"
    && modelAdapter.paidFallback === false\n    && modelAdapter.trustedServerContext === true;

  if (!adapterReady) {
    return {
      version: TIANHENG_ECONOMIC_AI_VERSION,
      status: "BLOCKED",
      reason: "尚未接入經核實零費用、且不會付費回退的模型介接器；未呼叫任何模型。",
      provider_called: false,
      results: TIANHENG_ECONOMIC_ENGINES.map(({id,name}) => ({
        engine_id:id, engine_name:name, status:"BLOCKED",
        summary:"等待零費用模型核心完成核實與接入。"
      }))
    };
  }

  const results = [];
  // Sequential calls avoid a burst of 12 requests and make usage auditable.
  for (const engine of TIANHENG_ECONOMIC_ENGINES) {
    const prior = engine.id === "GE12"
      ? results.map(({engine_id,status,output}) => ({engine_id,status,output}))
      : [];
    const userPrompt = [
      "使用者問題：", question,
      "本次可用資料與來源：", asText(context),
      engine.id === "GE12"
        ? "前十一引擎結果（請獨立覆核、指出矛盾與反方解釋）："
        : "其他引擎的分析結果不提供給你；請保持獨立研判。",
      ...(engine.id === "GE12" ? [asText(prior)] : []),
      "請依你的專業職責獨立分析。沒有足夠證據時必須明確回報資料不足。"
    ].join("\n\n");

    try {
      const raw = await modelAdapter.generate({
        systemPrompt: engine.systemPrompt,
        userPrompt,
        maxOutputTokens
      });
      const output = safeJson(raw);
      const status = STATUSES.has(output.status) ? output.status : "REQUIRES_TEST";
      results.push({
        engine_id: engine.id,
        engine_name: engine.name,
        status,
        output
      });
    } catch (error) {
      results.push({
        engine_id: engine.id,
        engine_name: engine.name,
        status: "REQUIRES_TEST",
        error: String(error?.message ?? error),
        summary: "模型呼叫失敗或回應格式無法解析；不得以空值補造結論。"
      });
    }
  }

  return {
    version: TIANHENG_ECONOMIC_AI_VERSION,
    status: results.every((r) => r.status === "CONFIRMED") ? "CONFIRMED" : "NOT VERIFIED",
    provider_called: true,
    model: { provider: modelAdapter.provider, name: modelAdapter.model },
    execution_order: results.map((r) => r.engine_id),
    results
  };
}
