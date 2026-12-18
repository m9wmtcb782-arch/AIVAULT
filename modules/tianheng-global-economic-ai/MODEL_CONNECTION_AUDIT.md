# 天衡全球經濟 AI：模型介接核驗

## 現況盤點
- 第一基地 Supabase 專案 `clcddygkaaqqtsbswgdf`：ACTIVE_HEALTHY（唯讀查詢）。
- 已部署的 `tianheng-global-economic-ai` Function：ACTIVE，第 2 版，`verify_jwt=true`；目前部署版仍是 12 引擎設計。
- PR 分支的 Function 原始碼與本機模組已擴充至 24 引擎，但尚未部署。
- 實際部署 `ai-gateway`：ACTIVE、第 84 版、`verify_jwt=false`；既有內部認證在未設定 Secret 時可能 fail-open。未讀取或輸出任何 Secret。
- Gemini Free Tier 是否適用於 AIVAULT 實際 Google 專案、指定模型及可用配額：NOT VERIFIED。

## 24 引擎執行架構
- GE01–GE11：各自獨立分析原始問題及證據。
- GE12：只讀取 GE01–GE11 結果，進行第一階段綜合覆核。
- GE13–GE23：各自讀取原始問題、證據及 GE01–GE12 結果，執行專業判斷。
- GE24：讀取 GE01–GE23 完整結果，作最終綜合決策與反方裁決。
- 24 個引擎是共用模型上的專業角色與推理契約，不是 24 個獨立訓練的基礎模型。
- 單次完整分析最多 24 次模型呼叫；每次最多 450 個輸出 token，並逐一執行；任何一次失敗即停止後續呼叫並將未執行引擎標記 BLOCKED。
- 這個上限不代表 Google Free Tier 足夠，也不能保證每次完整分析都可完成。

## 零支出與安全
- Edge Function 原始碼保留 `MODEL_CALLS_ENABLED=false` 硬閘門。
- Gemini Free Tier、模型資格、RPM／TPM／RPD 與帳務狀態未核實；不得啟用。
- 不設定付費回退；不得自動切換 Groq、Grok 或其他供應商。
- Function 只讀取伺服器端環境變數，不將 API Key 放入前端。
- CORS 限制第一基地 Pages origin；部署必須維持 `verify_jwt=true`。
- 冷卻時間僅為單一 isolate 內的輔助限制，不是全域或跨實例配額保證。
- 不使用 service_role，不寫入資料庫，不修改 RLS。
- 不修改既有 ai-gateway、tianheng-stock-reasoning、暗星、曙光或協作池。

## 驗收狀態
- GE01–GE24 規格：已寫入 PR 分支。
- 24 引擎協調器與前台目錄：已寫入 PR 分支。
- Edge Function 24 引擎原始碼：已寫入 PR 分支，未部署。
- 自動化測試：REQUIRES TEST；目前沒有此 PR head 的 workflow run。
- Gemini 免費資格及帳務：NOT VERIFIED。
- Supabase 實際部署版仍為 12 引擎，模型呼叫硬關閉。
- Pages／iPhone 瀏覽器實測：REQUIRES TEST。
