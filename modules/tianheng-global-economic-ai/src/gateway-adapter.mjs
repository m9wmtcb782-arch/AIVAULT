/**
 * Zero-cost-only adapter for Tianheng's existing AIVAULT AI Gateway.
 *
 * Important:
 * - This adapter never calls Gemini directly and never contains API keys.
 * - It requests allowed_providers=["gemini"] so Gateway cannot fail over to Groq/Grok.
 * - Free-tier eligibility is NOT discoverable from the Gateway response.
 * - Keep freeTierVerified=false until the operator checks the actual AI Studio
 *   project tier, model availability, remaining quota, and that billing is off.
 */
export function createGeminiOnlyGatewayAdapter({
  invoke,
  freeTierVerified = false,
  model = "gemini-3.6-flash"
} = {}) {
  if (typeof invoke !== "function") {
    throw new TypeError("invoke 必須是既有 Supabase Functions invoke 函式");
  }

  const verified = freeTierVerified === true;

  return Object.freeze({
    provider: "gemini",
    model,
    costStatus: verified ? "CONFIRMED_FREE" : "NOT_VERIFIED",
    paidFallback: false,

    async generate({ systemPrompt, userPrompt, maxOutputTokens = 700 } = {}) {
      if (!verified) {
        const error = new Error(
          "Gemini 免費資格尚未由操作者核實；為遵守零支出原則，已阻擋模型呼叫。"
        );
        error.code = "FREE_TIER_NOT_VERIFIED";
        throw error;
      }

      const { data, error } = await invoke("ai-gateway", {
        body: {
          capability: "chat",
          provider: "gemini",
          model,
          allowed_providers: ["gemini"],
          agent: "tianheng-global-economic-ai",
          temperature: 0.1,
          max_tokens: Math.min(Math.max(Number(maxOutputTokens) || 700, 64), 1200),
          messages: [
            { role: "system", content: String(systemPrompt || "") },
            { role: "user", content: String(userPrompt || "") }
          ]
        }
      });

      if (error) {
        throw new Error("AIVAULT Gateway 呼叫失敗：" + String(error.message || error));
      }
      if (!data || data.success !== true) {
        throw new Error("AIVAULT Gateway 未回報成功；不會改走其他供應商。");
      }
      if (data.provider !== "gemini" || data.fallback === true) {
        throw new Error("供應商驗證失敗：本次不是純 Gemini 請求，結果已拒絕。");
      }

      const content = data.content ?? data.text ?? data.message ?? data.analysis;
      if (typeof content !== "string" || !content.trim()) {
        throw new Error("Gemini 回傳空內容；不得以模擬結果代替。");
      }
      return content;
    }
  });
}
