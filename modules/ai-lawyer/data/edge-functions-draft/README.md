# Edge Function 擴充草案（Bot 02，第二階段）— 僅規劃，未修改、未部署

## 現況（CONFIRMED）
- 第一基地已部署 **107** 個 Edge Functions，超過 100 上限 → 只能更新既有 Function。
- \`legal-research\` v29（verify_jwt=false）：即時抓官方網頁，不碰資料庫。
- \`dark-star-legal-ingest\` v30（verify_jwt=true）：以 service role 寫入 dark_star_legal_sources/sections/uploads；同名來源會覆寫 raw_text 並刪除舊 sections；分段只認簡體「条」。
- 兩個 Function 的原始碼**不在 repo main**。

## 第二階段前置步驟（需核准）
1. 以唯讀方式下載目前已部署的 \`legal-research\` v29 與 \`dark-star-legal-ingest\` v30 原始碼，原樣存入分支（例如 \`modules/ai-lawyer/data/edge-functions-draft/baseline/\`），作為回復基準。
2. 在分支上製作擴充版本，逐項比對舊請求的回應是否一致。
3. 部署屬於正式環境變更，須開創者另行核准。

## legal-research 擴充原則
- 保留原 POST \`{query|question, kind}\` 流程，程式路徑一字不改地先判斷：若 body 沒有 \`route\` 且沒有 query string \`route\`，走原流程。
- 新增 \`route\` = research / statutes / judgments / sentiment，只讀 \`ai_lawyer_*\` 資料表（使用 anon key + RLS 或 service role 唯讀查詢）。
- 加入 limit 上限、參數驗證、錯誤碼；不輸出任何金鑰。
- 若資料表尚未建立（migration 未套用），新 route 回 503 \`SCHEMA_NOT_READY\`，不影響舊流程。

## dark-star-legal-ingest 擴充原則
- 保留既有 PRC 憲法匯入流程不變。
- 新增 \`mode\`：
  - \`ai_lawyer_statutes_open_data\`：接收一批已在離線端解析好的法規 JSON（來源為全國法規資料庫 OpenAPI），計算 SHA-256、去重、寫入 \`ai_lawyer_*\`，並記錄批次與失敗。
  - \`ai_lawyer_judgments\`：寫入裁判（需裁判 API 帳號，BLOCKED）。
  - \`ai_lawyer_news\`：寫入新聞標題、摘要、連結、授權。
- 新 mode 一律**不寫入、不刪除** dark_star_legal_* 既有資料。
- 下載與解析大型開放資料檔（命令檔解壓後 112 MB）可能超過 Edge Function 資源限制 → 建議在離線端（GitHub Actions 既有排程或本機）解析、切批，再分批送到 Function；是否可行 REQUIRES TEST。不得新增第二套 GitHub Actions workflow。

## 回復方式
- Edge Function：以保存的 v29 / v30 原始碼重新部署（需核准）。
- 資料庫：執行 \`data/ai-lawyer/migrations/001_ai_lawyer_schema_extension.down.sql\`。
