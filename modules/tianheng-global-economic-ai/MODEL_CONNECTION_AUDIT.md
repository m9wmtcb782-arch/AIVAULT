# 天衡全球經濟 AI：模型介接核驗

## 現況盤點
- 第一基地 Supabase 專案 `clcddygkaaqqtsbswgdf`：ACTIVE_HEALTHY（唯讀查詢）。
- 實際部署 `ai-gateway`：ACTIVE、第 84 版、`verify_jwt=false`。
- 已部署 Gateway 原始碼的 `checkInternalAuth`：若 `AI_GATEWAY_INTERNAL_SECRET` 與 `GATEWAY_INTERNAL_SECRET` 都不存在，會直接回傳允許；若有設定，則要求 `x-aivault-internal` 或 Bearer 值等於該內部密鑰。
- 目前無法從安全唯讀盤點確認上述密鑰是否已設定；沒有讀取或輸出任何 Secret。
- Gateway 支援 `allowed_providers`，可以將本次模型請求限制為 Gemini。
- Gateway 的預設 Groq 模型為 `openai/gpt-oss-120b`，官方價格頁列有 Token 單價，不可把 Groq 預設備援當成零費用。
- Gateway 的 Gemini 預設模型為 `gemini-3.6-flash`。
- Gemini Free Tier 是否適用於 AIVAULT 實際使用的 Google 專案、模型及配額：NOT VERIFIED。

## 介接設計
`src/gateway-adapter.mjs`：
- 僅接受受信任伺服器端提供的 `invoke` callback。
- 瀏覽器／非受信任環境一律阻擋。
- 僅傳入 `provider: "gemini"` 及 `allowed_providers: ["gemini"]`。
- 驗證 Gateway 回應必須是 `provider === "gemini"` 且 `fallback !== true`。
- 不含 API Key 或內部密鑰；不得將內部密鑰放入前端。

## 零費用閘門
Adapter 預設 `serverSideTrustedContext=false`、`freeTierVerified=false`，不呼叫任何模型。
只有在：
1. 受信任的伺服器端橋接層已完成安全驗證；
2. 操作者確認 Google AI Studio 專案屬 Free Tier；
3. 指定模型可用且仍有配額；
4. 確認沒有啟用計費／付費回退；
才可由伺服器端明確啟用。
此旗標不是 Google 即時帳務證明；專案狀態改變時必須停用。

## 尚未完成／阻擋
- Gateway 的 `verify_jwt=false` 及內部驗證 fail-open 設計必須先由使用者授權後才能調整；本次沒有修改 Edge Function。
- 若內部 Secret 已設定，現有前端 invoke 無法安全提供該密鑰；需要獨立、受 JWT 驗證的伺服器端橋接層。
- Gemini Free Tier 狀態未核實。
- 12 引擎完整研判最多會產生 12 次模型請求；必須先查看 AI Studio 實際 RPM／TPM／RPD 再啟用。
- 本次沒有發送 Gemini／Groq／Grok 請求。
- 本次沒有修改資料庫、RLS、Edge Functions、Secrets 或部署設定。
