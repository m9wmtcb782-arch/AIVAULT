# 天衡全球經濟 AI：模型介接核驗

## 現況
- 第一基地已有 Supabase Edge Function `ai-gateway`。
- Gateway 已支援 Gemini、Groq、Grok 等供應商路由。
- Gateway 支援請求層 `allowed_providers`，可把本模型請求限制為 `["gemini"]`。
- Gateway 的預設 Groq 模型為 `openai/gpt-oss-120b`；官方價格頁列出輸入與輸出 Token 單價，因此不能將 Groq 預設備援當作零費用。
- Gateway 現有 Gemini 預設模型為 `gemini-3.6-flash`。
- Gemini Free Tier 是否適用於 AIVAULT 目前使用的 Google 專案、實際模型及可用額度，NOT VERIFIED。

## 介接設計
`src/gateway-adapter.mjs` 使用既有 Supabase Functions invoke callback，不接觸金鑰。
每個推理引擎請求均傳入：
- `provider: "gemini"`
- `allowed_providers: ["gemini"]`
- `agent: "tianheng-global-economic-ai"`
- 明確的 system/user messages 與輸出 Token 上限

收到回應後再檢查 `provider === "gemini"` 且 `fallback !== true`。若供應商不符，拒絕結果。

## 零費用閘門
Adapter 預設 `freeTierVerified=false`，不呼叫任何模型。
只有在操作者自行確認 Google AI Studio 專案目前屬於 Free Tier、指定模型可用、尚有配額、未綁定計費，且明確設定 `freeTierVerified=true` 後才允許呼叫。
此旗標不是 Google 的即時帳務證明；如專案狀態改變，必須先停用。
不得啟用自動付費、綁定付款方式、升級方案或付費回退。

## 重要限制
- 尚未確認專案 Free Tier 狀態。
- 本次沒有發送 Gemini/Groq/Grok 請求。
- 本次沒有修改 Supabase Edge Function、資料庫、RLS、Secrets 或部署設定。
- 12 引擎每次完整研判會產生最多 12 次模型請求；必須先查看 AI Studio 對指定模型的實際 RPM/TPM/RPD，再決定是否執行完整流程。
