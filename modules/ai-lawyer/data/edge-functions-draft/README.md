# Edge Function 擴充草案（Bot 02，第二階段）— 僅規劃，未修改、未部署

## 現況（CONFIRMED）
- 第一基地已部署 **107** 個 Edge Functions，超過 100 上限 → 只能更新既有 Function。
- `legal-research` v29（verify_jwt=false）：即時抓官方網頁，不碰資料庫。
- `dark-star-legal-ingest` v30（verify_jwt=true）：以 service role 寫入 dark_star_legal_sources/sections/uploads；同名來源會覆寫 raw_text 並刪除舊 sections；分段只認簡體「条」。
- 兩個 Function 的原始碼**不在 repo main**。

## 第二階段前置步驟（需核准）
1. 以唯讀方式下載目前已部署的 `legal-research` v29 與 `dark-star-legal-ingest` v30 原始碼，原樣存入分支（例如 `modules/ai-lawyer/data/edge-functions-draft/baseline/`），作為回復基準。
2. 在分支上製作擴充版本，逐項比對舊請求的回應是否一致。
3. 部署屬於正式環境變更，須開創者另行核准。

## legal-research 擴充原則
- 保留原 POST `{query|question, kind}` 流程，程式路徑一字不改地先判斷：若 body 沒有 `route` 且沒有 query string `route`，走原流程。
- 新增 `route` = research / statutes / judgments / sentiment，只讀 `ai_lawyer_*` 資料表（使用 anon key + RLS 或 service role 唯讀查詢）。
- 加入 limit 上限、參數驗證、錯誤碼；不輸出任何金鑰。
- 若資料表尚未建立（migration 未套用），新 route 回 503 `SCHEMA_NOT_READY`，不影響舊流程。

## dark-star-legal-ingest 擴充原則
- 保留既有 PRC 憲法匯入流程不變。
- 新增 `mode`：
  - `ai_lawyer_statutes_open_data`：接收一批已在離線端解析好的法規 JSON（來源為全國法規資料庫 OpenAPI），計算 SHA-256、去重、寫入 `ai_lawyer_*`，並記錄批次與失敗。
  - `ai_lawyer_judgments`：寫入裁判（需裁判 API 帳號，BLOCKED）。
  - `ai_lawyer_news`：寫入新聞標題、摘要、連結、授權。
- 新 mode 一律**不寫入、不刪除** dark_star_legal_* 既有資料。
- 下載與解析大型開放資料檔（命令檔解壓後 112 MB）可能超過 Edge Function 資源限制 → 建議在離線端（GitHub Actions 既有排程或本機）解析、切批，再分批送到 Function；是否可行 REQUIRES TEST。不得新增第二套 GitHub Actions workflow。

## 回復方式
- Edge Function：以保存的 v29 / v30 原始碼重新部署（需核准）。
- 資料庫：執行 `data/ai-lawyer/migrations/001_ai_lawyer_schema_extension.down.sql`。

---

## Wave 2 草稿（未部署）

### 11 條路由（CONFIRMED，來源：origin/feat/ai-lawyer-step1-3-contracts 與 origin/feat/ai-lawyer-step1-3-integration 的 `modules/ai-lawyer/contracts/unified-api.schema.json`）
`intake`、`case-analysis`、`evidence`、`opponent-analysis`、`strategy`、`documents`、`research`、`statutes`、`judgments`、`sentiment`、`voice-session`。
Bot 04 的 `health`、`cases` 為暫定路由，不在 11 條內；呼叫時回 400 `INVALID_ROUTE` 並標示 provisional。

### legal-research/
- `index.ts`：v29 原始碼 + 前置 route 判斷。沒有 route（query 或 body）時走 v29 原流程。
- `route-handler.mjs`：分流邏輯（Node 可測試）。
  - 公開資料路由：`research`、`statutes`、`judgments`、`sentiment`，只讀 `ai_lawyer_*`；拒絕 `case_id` 等案件機密欄位（`CONFIDENTIAL_IN_PUBLIC_SEARCH`）。
  - `statutes`：繁中法規名稱／pcode／條號（含中文數字與「之」）查詢；`as_of_date` 以半開區間選版本。
  - 需登入路由（intake、case-analysis、evidence、opponent-analysis、strategy、documents、voice-session）：未登入 401；已登入回 501 `ROUTE_NOT_IMPLEMENTED`，標示負責的 Bot 03 / Bot 04。
  - 資料表未建立：503 `SCHEMA_NOT_READY`。
  - 金鑰只從 `Deno.env.get("SUPABASE_URL")`、`Deno.env.get("SUPABASE_ANON_KEY")` 讀取，使用呼叫者的 Authorization 讓 RLS 生效。

### dark-star-legal-ingest/
- `index.ts`：v30 原始碼 + 前置 mode 判斷。沒有 `ai_lawyer_` mode 時走 v30 原本 PRC 憲法流程。
- `ai-lawyer-ingest-handler.mjs`：`ai_lawyer_statutes_open_data`、`ai_lawyer_judgments_upload`、`ai_lawyer_news_metadata`。
  - 需 service role（或 `AI_LAWYER_INGEST_ADMIN_TOKEN`），否則 403。
  - 20 欄位驗證、內容 SHA-256 比對、同內容略過、同版本不同雜湊 → 記錄衝突並隔離保存，既有紀錄不修改。
  - 批次寫入 `ai_lawyer_import_batches`，失敗與衝突寫入 `ai_lawyer_import_failures`。
  - 只寫 `ai_lawyer_*`，不寫入、更新或刪除 `dark_star_legal_*`。

### 驗證
- `deno check` 兩個 index.ts 通過。
- 以 Deno 在本機攔截 `Deno.serve`，對 v29 / v30 備份與草稿送出相同的無 route / 無 mode 請求，狀態碼與回應內容逐一相同。
- `tests/edge-drafts.test.mjs` 測試分流、向後相容判斷與 ingest mode。
