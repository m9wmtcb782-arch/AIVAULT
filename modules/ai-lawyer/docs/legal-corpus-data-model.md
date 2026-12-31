# 暗星法律知識庫：標準化資料模型與解析器契約

狀態：設計提案；尚未建立資料表、尚未執行 migration、尚未匯入資料。官方原始檔仍未取得，故本文件只定義標準化後的內部格式，不宣稱已知官方 XML schema。

## 設計原則

1. 法律與命令分層保存：`instrument_level=law|order`，施行細則等命令不得混入法律層。
2. 原始來源與解析後資料分離：每次下載都是獨立 import run，保留 SHA-256、來源、擷取時間及 parser 版本。
3. 條文版本不可覆寫：修法後新增版本紀錄；以有效日期判斷適用版本，不能只取最新下載內容。
4. 廢止與尚未生效分開表示：`repealed`、`effective_date`、`effective_content` 不可合併成單一 active flag。
5. 可追溯：每筆法規及條文都保留官方 URL、來源資料集及內容 hash。
6. 最小化個資：官方法規 corpus 不收納使用者案情、當事人姓名、逐字稿或上傳文件。

## 建議資料表（尚未執行）

建議放在非 Data API 暴露的私有 schema（例如 `legal_private`），避免公開 REST API 自動暴露。所有表仍啟用 RLS；未定義明確授權前不建立寬鬆 policy。Supabase 2026-10-30 起對既有專案逐步套用新表預設不自動暴露 Data API 的變更；GRANT 與 RLS 是不同安全層，不能把其中一個當成另一個。部署前須再次確認專案 Data API 設定。

### 1. legal_sources
- `id` text primary key：`taiwan_law_xml` / `taiwan_order_xml`
- `jurisdiction` text not null check = TW
- `instrument_level` text not null check in law/order
- `dataset_url`, `download_url`, `license`, `attribution` text not null
- `update_frequency` text；`source_status` text
- `created_at`, `updated_at` timestamptz

### 2. legal_import_runs
- `id` uuid primary key
- `source_id` text references legal_sources
- `retrieved_at` timestamptz not null
- `source_content_hash` char(64) not null
- `parser_version` text not null
- `status` text check in staged/validated/rejected/committed
- `instrument_count`, `article_count` integer not null default 0
- `error_code` text nullable
- Unique `(source_id, source_content_hash)` to prevent duplicate imports.

### 3. legal_instruments
- `id` uuid primary key
- `source_id` text references legal_sources
- `source_key` text nullable：官方來源識別碼（只有在實際檔案提供時才填；不得假設存在）
- `jurisdiction` text not null check = TW
- `instrument_level` text not null check in law/order
- `law_name` text not null
- `official_url` text not null
- `latest_amendment_date` date nullable
- `effective_date` date nullable
- `effective_content` text nullable
- `repealed` boolean not null default false
- `metadata` jsonb not null default '{}'
- `content_hash` char(64) not null
- Unique `(source_id, source_key, content_hash)`; do not assume pcode exists until confirmed in source.

### 4. legal_article_versions
- `id` uuid primary key
- `instrument_id` uuid references legal_instruments
- `article_number` text not null
- `article_text` text not null
- `chapter_path` text[] nullable
- `article_order` integer nullable
- `valid_from`, `valid_to` date nullable
- `content_hash` char(64) not null
- `import_run_id` uuid references legal_import_runs
- Unique `(instrument_id, article_number, content_hash)`; retain changed text as a new row.

### 5. legal_source_citations
- `id` uuid primary key
- `instrument_id` uuid references legal_instruments
- `article_version_id` uuid references legal_article_versions nullable
- `official_url` text not null
- `source_dataset_url` text not null
- `attribution` text not null
- `retrieved_at` timestamptz not null

## 版本適用規則

- `valid_from` 應由官方生效日期／沿革資料確定；若來源無法確認，不得自行推算。
- `valid_to` 只在官方資料足以證明前一版本失效時填入。
- 若同一條文有多個版本且查詢日期不明，回覆應先詢問適用日期，或明確列出版本差異。
- 未生效條文不得當成目前有效條文。
- 廢止法規仍保留供歷史查詢，但預設不得當作現行規範引用。
- 每次匯入先進 staging；通過筆數、必填欄位、hash、版本衝突及官方連結檢查後才可標記 committed。

## Parser adapter contract

實際 XML parser 尚未實作。未來 parser 必須分兩階段：
1. source adapter：只在取得並固定官方 XML/ZIP fixture 後，按真實 schema 解析成 canonical records。
2. canonical validator：使用 `backend/legal-corpus-contract.mjs` 驗證 instrument/article/import-run records。

目前 validator 只接受已正規化物件，不解析 XML、不下載、不連線 Supabase、不判斷法律效力。任何未知欄位、來源與位階不匹配、非法日期或 hash 均拒絕。

## 安全與部署界線

- 本次只新增程式契約及設計文件；不建立 schema、不寫 migration、不執行 SQL。
- 未來私有 schema 不應授予 anon/authenticated 直接讀寫；Edge Function 必須先驗證 AIVAULT 使用者，再由伺服器端最小權限角色存取。
- 不使用 SECURITY DEFINER 繞過 RLS；不把 service-role/secret key 放入前端。
- 不修改既有 RLS，不關閉 RLS，不變更既有已部署 Edge Function。
- 新表即使在 private schema 仍啟用 RLS，並以明確角色授權。
- 先在可回復的 migration／測試環境驗證政策，再討論正式部署。

## 尚未完成

- 官方 XML/ZIP 位元組與 schema：NOT VERIFIED。
- Source-specific XML parser：NOT IMPLEMENTED。
- Supabase tables/migrations/RLS policies：DESIGN ONLY。
- 匯入、版本比對、引用檢索與法律答覆整合：NOT IMPLEMENTED。
