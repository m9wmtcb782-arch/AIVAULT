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
 *   trustedServerContext:true,
 *   generate({systemPrompt,userPrompt,maxOutputTokens}) => Promise<string|object>
 * }
 *
 * Adapter metadata is a gate, not independent proof of provider billing terms.
 * The operator must verify project/model eligibility and billing before enabling it.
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
    && modelAdapter.paidFallback === false
    && modelAdapter.trustedServerContext === true;

  if (!adapterReady) {
    return {
      version: TIANHENG_ECONOMIC_AI_VERSION,
      status: "BLOCKED",
      reason: "尚未接入經核實零費用、且不會付費回退的模型介接器；未呼叫任何模型。",
      provider_called: false,
      results: TIANHENG_ECONOMIC_ENGINES.map(({id,name,layer}) => ({
        engine_id:id, engine_name:name, layer, status:"BLOCKED",
        summary:"等待零費用模型核心完成核實與接入。"
      }))
    };
  }

  const results = [];
  // Sequential execution avoids a burst. GE01–GE11 analyze independently;
  // GE12 reviews that first analysis layer. GE13–GE23 judge using the original
  // evidence plus GE01–GE12. GE24 is the final integrated decision/rebuttal.
  for (const engine of TIANHENG_ECONOMIC_ENGINES) {
    const prior = engine.id === "GE12"
      ? results.filter((r) => Number(r.engine_id.slice(2)) <= 11)
      : Number(engine.id.slice(2)) >= 13 && Number(engine.id.slice(2)) <= 23
        ? results.filter((r) => Number(r.engine_id.slice(2)) <= 12)
        : engine.id === "GE24"
          ? results
          : [];

    const userPrompt = [
      "使用者問題：", question,
      "本次可用資料與來源：", asText(context),
      engine.id === "GE12"
        ? "第一階段前十一引擎結果（請獨立覆核、指出矛盾與反方解釋）："
        : Number(engine.id.slice(2)) >= 13 && Number(engine.id.slice(2)) <= 23
          ? "第一階段 GE01–GE12 分析結果（請執行你的專屬判斷，不要只重述分析）："
          : engine.id === "GE24"
            ? "前二十三引擎完整結果（請進行最終綜合決策及反方裁決）："
            : "其他引擎的分析結果不提供給你；請保持獨立研判。",
      ...(prior.length ? [asText(prior.map(({engine_id,status,output,error}) => ({engine_id,status,output,error})))] : []),
      "請依你的專業職責分析。沒有足夠證據時必須明確回報資料不足；不得以其他引擎的結論取代自己的判斷。"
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
        layer: engine.layer,
        status,
        output
      });
    } catch (error) {
      results.push({
        engine_id: engine.id,
        engine_name: engine.name,
        layer: engine.layer,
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
    analysis_engine_count: 12,
    judgment_engine_count: 12,
    results
  };
}
