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
- 已在 PR 分支新增獨立 Edge Function 原始碼：`supabase/functions/tianheng-global-economic-ai/`；僅屬 GitHub 分支內容，尚未部署。
- 新函式設定目標為 `verify_jwt=true`，只接受已登入使用者的請求；不使用 service_role、不寫入資料庫、不讀取既有 Gateway Secret。
- 新函式目前另有程式碼硬閘門 `MODEL_CALLS_ENABLED=false`；即使環境中意外存在相關 Secret，也不會發出模型請求。必須先經人工核驗後才可由後續明確變更啟用。\n- 新函式直接呼叫 Gemini API，必須同時具備伺服器端 `GEMINI_API_KEY`、`TIANHENG_GEMINI_MODEL`、`TIANHENG_GEMINI_FREE_TIER_CONFIRMED=YES`、`TIANHENG_GEMINI_BILLING_DISABLED=YES`；任何一項缺少即 BLOCKED，模型呼叫數為 0。
- 模型請求逐引擎執行、無重試、無 Groq/Grok/其他付費備援；第一個引擎失敗即停止後續請求，GE12 僅在前 11 個引擎均成功解析後執行。
- 單次請求最多 12 次模型呼叫；每次 10 秒逾時，並設有單一 Edge isolate 30 秒冷卻（非全域配額保證）。
- CORS 僅允許第一基地 Pages origin；函式只接受 POST，並要求 Bearer JWT。部署時必須設定 `verify_jwt=true`。
- 目前沒有讀取 Gemini 專案的即時 Free Tier／Billing 狀態，因此程式碼硬閘門保持關閉；函式雖已部署，但模型呼叫固定為 0。
- 本次沒有修改資料庫、RLS、既有 Edge Functions、Secrets 或部署設定；沒有發送任何 Gemini／Groq／Grok 請求。
