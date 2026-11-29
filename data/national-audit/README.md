# National Audit Public Dataset Repository

第一基地公開審計／財稅資料倉儲。

- `raw/`：官方原始檔，唯讀，不可改寫。
- `parsed/`：解析後的 JSON／摘錄，與原始檔分開存放。
- `manifest.json`：每筆資料的名稱、機關、官方網址、期間、下載時間、原始檔名、格式、SHA-256、分類、是否可解析、是否已模擬、版本。
- `reports/`：雙盲模擬產生的 PDF 報告。

大檔案不寫入 Postgres。若未來使用 Supabase Storage，只提交 migration 檔，不直接寫入正式環境。


> 本目錄若出現在 `feat/tianheng-audit-blind-sim`，只作為推理與頁面的開發輸入。正式的 National Audit Public Dataset Repository（raw／parsed／manifest 與 `national_audit_public_datasets` migration）由 `feat/national-audit-datasets` 負責，本分支不重複建置該資料庫。
