/**
 * Zero-cost-only adapter for Tianheng's existing AIVAULT AI Gateway.
 *
 * SERVER-SIDE ONLY:
 * - The deployed ai-gateway currently has verify_jwt=false.
 * - Its internal auth fails open when no internal secret is configured.
 * - Never call it directly from a browser or expose an internal secret there.
 * - The injected invoke callback must be a trusted server-side bridge.
 *
 * Cost controls:
 * - Requests are restricted to Gemini only; no Groq/Grok provider fallback.
 * - Free-tier eligibility is not discoverable from the Gateway response.
 * - Keep freeTierVerified=false until the operator checks AI Studio tier,
 *   model availability, remaining quota, and confirms billing is disabled.
 */
export function createGeminiOnlyGatewayAdapter({
  invoke,
  serverSideTrustedContext = false,
  freeTierVerified = false,
  model = "gemini-3.6-flash"
} = {}) {
  if (typeof invoke !== "function") {
    throw new TypeError("invoke 必須是受信任伺服器端橋接函式");
  }

  const trusted = serverSideTrustedContext === true;
  const verified = freeTierVerified === true;

  return Object.freeze({
    provider: "gemini",
    model,
    costStatus: verified ? "CONFIRMED_FREE" : "NOT_VERIFIED",
    paidFallback: false,
    trustedServerContext: trusted,

    async generate({ systemPrompt, userPrompt, maxOutputTokens = 700 } = {}) {
      if (!trusted) {
        const error = new Error("模型 Gateway 只能由受信任伺服器端呼叫；瀏覽器端請求已阻擋。");
        error.code = "UNTRUSTED_CLIENT_CONTEXT";
        throw error;
      }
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
