# AIVAULT AI LAWYER — Bot 02（後端資料工程）第一階段盤點報告與第二階段設計

- 負責：Bot 02（後端資料工程），總指揮：Grok Bot 01
- 基地：GitHub `m9wmtcb782-arch/AIVAULT`、Supabase `clcddygkaaqqtsbswgdf`（第一基地）
- 分支：`feat/ai-lawyer-bot02-data`（自 `origin/main` 5b998b9b 分出）
- 盤點時間：2026-12-19 19:40–20:10（臺北時間）
- 性質：**唯讀盤點 + 設計草稿**。未寫入 Supabase、未套用 migration、未部署 Edge Function、未修改 `main`。
- 第二基地 `homework-helper` / `svtkpdmqemidlasowqew`：完全未碰觸。

狀態標記：CONFIRMED（附證據）／NOT VERIFIED／REQUIRES TEST／BLOCKED。

---

## 1. Supabase 第一基地唯讀盤點

### 1.1 容量

| 項目 | 數值 | 狀態 |
|---|---|---|
| `pg_database_size(current_database())` | 1,660,783,763 bytes（pg_size_pretty：1584 MB） | CONFIRMED |
| PostgreSQL 版本 | 17.6 | CONFIRMED |
| public schema 合計 | 1539 MB | CONFIRMED |
| Storage 物件 | 148 個 bucket 項目合計約 39 MB（storage metadata 統計） | CONFIRMED |
| 距離 5 GB 警示門檻 | 約 3.4 GB（以 5×10^9 bytes 計：5,000,000,000 − 1,660,783,763 = 3,339,216,237 bytes） | CONFIRMED（算術） |
| 實際方案與方案上限 | 未查帳單 | NOT VERIFIED |
| 前一日健康檢查 | 1.42 GB（parent 對話紀錄）；今日 1584 MB | CONFIRMED（今日數字） |

最大的 10 張表（`pg_total_relation_size`）：

| 資料表 | 大小 |
|---|---|
| public.tax_audit_datasets | 545 MB |
| public.national_audit_parsed_rows | 276 MB |
| public.aivault_pool_agent_tasks | 171 MB |
| public.aivault_pool_agents | 143 MB |
| public.dark_star_ebook_pages | 110 MB |
| public.aivault_darkstar_heartbeat_runs | 55 MB |
| public.aivault_pool_agent_learning | 47 MB |
| public.aivault_learning_dispatch | 31 MB |
| public.aivault_corpus_study_assignments | 16 MB |
| public.aivault_mail_pool_registry | 15 MB |

法律相關表都不在前 10 名。`national_audit_parsed_rows` 死資料列（dead tuples）11,937、`tax_audit_datasets` 4,166（CONFIRMED）；這是天衡資料的維護議題，Bot 02 不動它。

### 1.2 I/O 與連線

| 項目 | 數值 | 狀態 |
|---|---|---|
| `max_connections` | 60 | CONFIRMED |
| 目前連線 / active / idle | 14 / 2 / 5（查詢當下） | CONFIRMED |
| 快取命中率 `blks_hit/(blks_hit+blks_read)` | 85.054%（累計值，低於一般建議的 99%） | CONFIRMED |
| deadlocks | 0 | CONFIRMED |
| temp_files / temp_bytes | 12,661 個 / 112,234,854,574 bytes（累計，約 112 GB 暫存寫入） | CONFIRMED |
| shared_buffers | 32,768 × 8 kB = 256 MB | CONFIRMED |
| work_mem | 3,500 kB | CONFIRMED |
| `default_text_search_config` | pg_catalog.english | CONFIRMED |

解讀：快取命中率偏低且暫存檔累計很大，代表有查詢在磁碟排序。AI LAWYER 的批次匯入必須小批次、避免大排序與大 JOIN，並避開尖峰時段。磁碟 I/O 的即時延遲與 IOPS 配額 NOT VERIFIED（唯讀 SQL 無法直接取得）。

### 1.3 擴充套件

| 套件 | 狀態 |
|---|---|
| pg_cron 1.6.4、pg_net 0.20.4、pg_stat_statements 1.11、pgcrypto 1.3、uuid-ossp 1.1、vector 0.8.2、supabase_vault 0.3.1 | 已安裝（CONFIRMED） |
| **pg_trgm 1.6** | **可用但未安裝**（CONFIRMED） |
| pgroonga 3.2.5、unaccent 1.1、pgmq 1.5.1 | 可用但未安裝（CONFIRMED） |
| zhparser | 不在可用清單查詢結果中 | NOT VERIFIED |

因此草稿 migration **不建立 pg_trgm**；中文全文檢索沿用既有 generated `tsvector`（`'simple'`）。`simple` 對中文以標點切詞，不會逐詞斷詞（既有 sections 的 tsvector 內容可證），所以關鍵詞搜尋需搭配條號／案號索引與 ILIKE。是否安裝 pg_trgm 屬 schema 變更，需開創者核准。

### 1.4 Edge Functions

| 項目 | 數值 | 狀態 |
|---|---|---|
| 已部署 Edge Functions 總數 | **107**（全部 ACTIVE） | CONFIRMED（list_edge_functions） |
| 100 個上限 | **已超過 7 個**，剩餘額度 0 | CONFIRMED |
| `legal-research` | 已部署，v29，verify_jwt=false，最後更新 2026-09-16 17:53（臺北時間） | CONFIRMED |
| `dark-star-legal-ingest` | 已部署，v30，verify_jwt=true，最後更新 2026-11-25 07:53（臺北時間） | CONFIRMED |
| repo `main` 內是否有這兩個 Function 的原始碼 | **沒有**（`supabase/functions/` 只有 22 個目錄，git 全歷史也找不到） | CONFIRMED |
| 已部署原始碼 | 以 `get_edge_function` 唯讀下載檢視（未修改） | CONFIRMED |

結論：第二階段**不得新增 Edge Function**，只能更新既有的 `legal-research` 與 `dark-star-legal-ingest`；而且更新前必須先把目前已部署的原始碼保存進 repo 分支，否則無法回復。

### 1.5 法律相關資料表（public）

找到 7 張：`dark_star_legal_sources`、`dark_star_legal_sections`、`dark_star_legal_citations`、`dark_star_legal_ingestion_runs`、`dark_star_legal_uploads`、`legal_cases`、`legal_citations`（CONFIRMED）。沒有 legal 相關 view。沒有名稱含 legal 的資料庫函式（CONFIRMED）。沒有 legal 相關 cron 工作（CONFIRMED）。沒有 legal 相關 storage bucket（CONFIRMED）。

#### 列數與大小（CONFIRMED，COUNT(*) 與 pg_*_relation_size）

| 資料表 | COUNT(*) | 總大小 | heap | 索引 | RLS |
|---|---|---|---|---|---|
| dark_star_legal_sources | 11 | 630,784 B | 8,192 B | 40,960 B | 啟用 |
| dark_star_legal_sections | 143 | 581,632 B | 180,224 B | 311,296 B | 啟用 |
| dark_star_legal_citations | 0 | 24,576 B | 0 | 16,384 B | 啟用 |
| dark_star_legal_ingestion_runs | 0 | 16,384 B | 0 | 8,192 B | 啟用 |
| dark_star_legal_uploads | 0 | 16,384 B | 0 | 8,192 B | 啟用 |
| legal_cases | 0 | 57,344 B | 0 | 49,152 B | 啟用 |
| legal_citations | 0 | 32,768 B | 0 | 24,576 B | 啟用 |

sources 的空間主要在 TOAST（581,632 B），因為 `raw_text` 存全文。sections 平均每列 1,248 B（平均 106 字），GIN 全文索引 221,184 B。

#### dark_star_legal_sources 欄位

| # | 欄位 | 型別 | 可空 | 預設 |
|---|---|---|---|---|
| 1 | id | uuid | NO | gen_random_uuid() |
| 2 | title | text | NO | |
| 3 | short_title | text | YES | |
| 4 | jurisdiction | text | NO | '中华人民共和国' |
| 5 | document_type | text | NO | '宪法' |
| 6 | edition | text | YES | |
| 7 | publication_info | text | YES | |
| 8 | effective_date | date | YES | |
| 9 | revision_date | date | YES | |
| 10 | language | text | NO | 'zh-CN' |
| 11 | source_type | text | NO | 'user_owned_book' |
| 12 | source_uri | text | YES | |
| 13 | storage_path | text | YES | |
| 14 | file_name | text | YES | |
| 15 | sha256 | text | YES | |
| 16 | rights_note | text | YES | |
| 17 | ingestion_status | text | NO | 'pending'（CHECK pending/processing/ready/failed/archived） |
| 18 | metadata | jsonb | NO | '{}' |
| 19 | created_at | timestamptz | NO | now() |
| 20 | updated_at | timestamptz | NO | now() |
| 21 | owner_id | uuid | YES | |
| 22 | raw_text | text | YES | |
| 23 | content_type | text | YES | |
| 24 | word_count | integer | YES | 0 |

限制：PK(id)；唯一索引 `dark_star_legal_sources_sha256_uidx (sha256) WHERE sha256 IS NOT NULL`；唯一索引 `ux_dark_star_legal_sources_title_edition (title, edition)`。
被參照：sections、ingestion_runs、uploads（ON DELETE CASCADE），`dark_star_ebooks.source_id`（SET NULL）、`dark_star_ebook_ingestion_jobs.source_id`（CASCADE）。
**注意：8 本 dark_star_ebooks 有 source_id，143 頁 dark_star_ebook_pages 有 source_section_id**（CONFIRMED）。刪除 legal sources/sections 會連動電子書，因此 Bot 02 設計完全不刪改這些表。

內容（CONFIRMED）：11 筆全部 **sha256 為 NULL**。內容是《中华人民共和国宪法》2018 年修正本（official_government_text）與使用者自有的法律教材、論文（多為簡體、預設法域為中國大陸），另有一筆「AIVAULT FlipBook Probe」。**沒有任何臺灣法規條文**。其中「當行政遇上科學」論文有 4 筆近似重複，因 sha256 皆為 NULL 而無法靠唯一索引去重。jurisdiction 欄位是自由文字（出現「中华人民共和国」「未指定」「美國法／比較法」），沒有標準法域代碼。

#### dark_star_legal_sections 欄位

id uuid PK；source_id uuid NOT NULL FK→sources ON DELETE CASCADE；parent_id uuid FK→sections SET NULL；ordinal integer NOT NULL；level text NOT NULL（CHECK preamble/part/chapter/section/article/paragraph/note/page）；article_number text；heading text；page_start int；page_end int；content text NOT NULL；normalized_content text；search_vector tsvector **GENERATED ALWAYS**（`to_tsvector('simple', coalesce(heading,'') || ' ' || coalesce(content,''))`）；embedding **jsonb**（不是 vector 型別）；embedding_model text；metadata jsonb NOT NULL '{}'；created_at；updated_at。
限制：UNIQUE(source_id, ordinal)。
索引：pkey、source_id_ordinal_key、`dark_star_legal_sections_source_idx (source_id, ordinal)`（與前者重複）、`dark_star_legal_sections_article_idx (source_id, article_number)`、`dark_star_legal_sections_search_idx` GIN(search_vector)。
內容：143 列全部屬於《中华人民共和国宪法》，全部有 search_vector 與 article_number，level 全為 article（CONFIRMED）。

#### dark_star_legal_citations 欄位

id uuid PK；source_section_id uuid NOT NULL FK→sections CASCADE；target_source_id uuid FK→sources SET NULL；target_section_id uuid FK→sections SET NULL；target_reference text；relation_type text NOT NULL 'cites'；note text；created_at。索引：pkey、`dark_star_legal_citations_source_idx (source_section_id)`。0 列。

#### dark_star_legal_ingestion_runs 欄位

id uuid PK；source_id uuid NOT NULL FK→sources CASCADE；input_format text NOT NULL；status text NOT NULL 'queued'（CHECK queued/processing/completed/failed）；pages_total、sections_total、chunks_total、embedding_total integer NOT NULL 0；error_message text；parser_version text；started_at；completed_at；created_at。只有 pkey 索引。0 列。

#### dark_star_legal_uploads 欄位

id uuid PK；source_id uuid NOT NULL FK→sources CASCADE；file_name；content_type；content text NOT NULL；char_count int NOT NULL 0；status（CHECK uploaded/processed/failed）；error_message；created_at。0 列。

#### legal_cases / legal_citations（另一套研究用表）

legal_cases：research_id、source_id FK→research_sources、court、case_number、case_year、decision_date、case_type、title、source_url、official_source、verification_status（PENDING/VERIFIED/PARTIALLY_VERIFIED/UNKNOWN/REJECTED）、decision_text、issues、holding、reasoning、legal_basis 與多個 context 欄位。0 列。
legal_citations：from_case_id、to_case_id（FK→legal_cases CASCADE）、citation_function（ADOPTS…MENTIONS）等。0 列。
這兩張表可作為裁判分析結果的延伸，但目前空白；Bot 02 不修改。

#### Trigger、RLS、權限

| 項目 | 結果 | 狀態 |
|---|---|---|
| Trigger（非內部） | 7 張 legal 表皆無 | CONFIRMED |
| RLS | 7 張皆啟用（relrowsecurity=true，未 FORCE） | CONFIRMED |
| RLS policy | **7 張皆 0 條 policy** | CONFIRMED（pg_policies 無資料；security advisor「rls_enabled_no_policy」列出全部 7 張） |
| anon / authenticated 權限 | 只有 REFERENCES/TRIGGER/TRUNCATE，沒有 SELECT | CONFIRMED |
| service_role 權限 | sources：完整 DML；sections：SELECT；citations、ingestion_runs、uploads：**沒有 SELECT/INSERT/UPDATE/DELETE**；legal_cases、legal_citations：INSERT/SELECT/UPDATE | CONFIRMED（information_schema.role_table_grants） |

解讀：目前 legal 表只能由 postgres 或具 bypass 權限的角色讀寫；前端 anon 讀不到（這也保護了使用者自有教材，不應改成公開）。`dark-star-legal-ingest` 使用 service role key，但它寫入的 uploads、ingestion_runs 對 service_role 沒有授權；該 Function 是否實際成功寫入 NOT VERIFIED（uploads 與 ingestion_runs 皆 0 列）。**Bot 02 不修改既有表的授權或 RLS。**

#### Advisor 摘要（CONFIRMED）

- Security：rls_enabled_no_policy 353、function_search_path_mutable 39、extension_in_public 2、anon_security_definer_function_executable 30、authenticated_security_definer_function_executable 48、auth_leaked_password_protection 1。
- Performance（legal 相關）：unindexed_foreign_keys 指出 citations.target_section_id、citations.target_source_id、ingestion_runs.source_id、sections.parent_id、uploads.source_id；unused_index 列出 legal_cases、legal_citations、sections、citations 的部分索引（因表很小或空白）。
- 這些都是既有物件，Bot 02 只記錄，不修正。

---

## 2. Repo 審查：legal-research 與 dark-star-legal-ingest

### 2.1 legal-research（已部署 v29，原始碼不在 repo）

行為（CONFIRMED，讀取已部署原始碼）：
- 只接受 POST；body `{query|question, kind}`，kind 必須是 `law` / `interpretation` / `case`。
- **不讀寫資料庫**。每次請求即時抓官方網頁：全國法規資料庫 `LawAll.aspx?pcode=` 或搜尋頁、憲法法庭 `jcc/zhtw/jep03/show?expno=`、裁判書查詢 `FJUD/default.aspx?kw=`。
- 內建 14 個法規名稱→pcode 對照（民法 B0000001、刑法 C0000001、憲法 A0000001、行政程序法、行政訴訟法、國家賠償法、公司法、勞動基準法、著作權法、個人資料保護法、消費者保護法、政府採購法、憲法訴訟法）。
- 回傳 `{success, source, kind, title, official_url, content, sections}`，content 是去除 HTML 的整頁文字。
- `verify_jwt=false`，任何人可呼叫，等同對官方網站的代理。
- 本次從 box 以 curl 連 `judgment.judicial.gov.tw` 得到 HTTP 503 且頁面內容為「Request Rejected … bot-defense」（CONFIRMED，box 端）；Edge Function 端是否也被擋 NOT VERIFIED。

### 2.2 dark-star-legal-ingest（已部署 v30，原始碼不在 repo）

行為（CONFIRMED）：
- POST `{title, edition, content, file_name, content_type}`，預設 title「中华人民共和国宪法」、edition「2018年修正本」。
- 以 service role 寫入 `dark_star_legal_sources`（以 title+edition 尋找；存在則**覆寫 raw_text** 並**刪除該來源全部 sections** 後重建），寫入 `dark_star_legal_sections`、`dark_star_legal_uploads`。
- 分段正規式只認**簡體「第…条」**，不認繁體「第…條」，也不處理「第 15-1 條」。
- **沒有** SHA-256 計算、沒有寫入 ingestion_runs、沒有批次、沒有法域參數、沒有歷史版本。
- 覆寫與刪除行為對電子書有連動風險（ebooks/pages 參照 sources/sections），第二階段不可直接拿來匯入臺灣法規。

### 2.3 其他可沿用項目（repo 內）

| 項目 | 位置 | 可沿用內容 | 狀態 |
|---|---|---|---|
| 法域辨識與官方網域白名單 | `supabase/functions/dark-star-photo-solve/legal-research.ts`、`legal-citation.ts` | CN/TW 法域判斷、https + gov.tw/gov.cn 白名單、條號解析（含「之」） | CONFIRMED |
| 天衡法規抓取器 | `modules/tianheng-blind-sim/tools/fetch-legal-sources.mjs` 與 `data/legal/*.json` | 從 law.moj.gov.tw 抓 LawAll、LawHistory、OldVer；保存原始頁與 SHA-256；解析公布日、修正日、沿革；缺漏欄位標 NOT VERIFIED、不補寫 | CONFIRMED |
| 既有 schema 慣例 | `supabase/migrations/*`、`supabase/rollback/*_down.sql` | view 使用 `security_invoker = true`；down 檔放 rollback 目錄 | CONFIRMED |
| `/api/legal/` 路由 | repo 內搜尋 | 找不到任何 `/api/legal/` 實作 | CONFIRMED（repo main） |

---

## 3. 可沿用項目 vs 缺口矩陣

| 需求 | 可沿用 | 缺口 | 狀態 |
|---|---|---|---|
| A. 臺灣現行法規條文庫＋全球法域欄位 | sources 有 jurisdiction/language 自由文字；legal-research 有 14 個 pcode | 資料庫內 0 筆臺灣法規；沒有 jurisdiction_code/country_code/language_code 標準欄位；沒有法規位階、類別、領域標籤 | CONFIRMED（缺口） |
| B. 司法資料（最高法院、最高行政法院、高等、地方、憲法法庭、大法庭、行政函釋） | legal_cases 有 court/case_number 欄位（0 列）；legal-research 可即時抓釋字與裁判查詢頁 | 沒有裁判、解釋、函釋資料表內容；沒有法院層級欄位；裁判 API 需申請帳號 | CONFIRMED（缺口）；裁判 API 帳號 BLOCKED（需開創者申請） |
| C. 歷史版本 | sources 有 effective_date/revision_date；天衡抓取器可解析沿革與歷史版本 | 沒有版本表、沒有 valid_from/valid_to、沒有新舊法差異、沒有 point-in-time 查詢 | CONFIRMED（缺口） |
| D. 新聞與公開輿論 | 無 | 沒有新聞表、授權欄位、輿論統計 | CONFIRMED（缺口） |
| E. 分批匯入、SHA-256 去重、全文搜尋、索引、更新與失敗紀錄、來源追蹤 | sources.sha256 唯一索引（但 11 筆皆 NULL）；sections 有 GIN 全文索引與條號索引；ingestion_runs 有狀態與錯誤欄位（0 列） | 匯入器不計算 SHA-256；沒有批次游標、失敗明細、來源登錄與授權；pg_trgm 未安裝 | CONFIRMED（缺口） |
| F. 優先沿用既有 4 張表 | 4 張表結構保留 | 既有表缺少版本、法域代碼、批次；且與電子書連動 | 設計採「新表 + nullable legacy FK 對應」，不改既有表 |

---

## 4. 免費、合法、公開資料來源清單

所有 URL 於 2026-12-19（臺北時間）以 curl 檢查。

| 來源 | URL | 檢查結果 | 授權／條件 | 狀態 |
|---|---|---|---|---|
| 全國法規資料庫 OpenAPI 說明 | https://law.moj.gov.tw/api/swagger/index.html | HTTP 200 | — | CONFIRMED |
| OpenAPI 規格 | https://law.moj.gov.tw/api/swagger/docs/v1 | HTTP 200 JSON；端點 `GET /Ch/Law/{fileType}`、`/Ch/Order/{fileType}`、`/En/Law/{fileType}`、`/En/Order/{fileType}`；說明「資料更新時間：2026/12/11」 | — | CONFIRMED |
| 中文法規_法律資料檔 | https://law.moj.gov.tw/api/Ch/Law/JSON | 下載成功，ZIP 6,139,338 B，內含 ChLaw.json 26,218,545 B | 政府資料開放授權條款-第1版、免費、每月更新（data.gov.tw dataset 18289） | CONFIRMED |
| 中文法規_命令資料檔 | https://law.moj.gov.tw/api/Ch/Order/JSON | 下載成功，ZIP 25,822,616 B，內含 ChOrder.json 112,565,839 B | 政府資料開放授權條款-第1版、免費、每月更新（dataset 18290） | CONFIRMED |
| 法規全文頁／沿革頁 | https://law.moj.gov.tw/LawClass/LawAll.aspx?pcode=B0000001 、LawHistory.aspx?pcode=B0000001 | HTTP 200 | 使用條款 NOT VERIFIED | CONFIRMED（可連線） |
| 政府資料開放授權條款第 1 版 | https://data.gov.tw/license | HTTP 200 | 須遵守條款（含顯名義務等） | CONFIRMED |
| 司法院資料開放平臺 | https://opendata.judicial.gov.tw/ | HTTP 200（回應慢，曾逾時一次） | 需申請帳號才能用裁判書 API | CONFIRMED（可連線） |
| 司法院裁判書開放 API 規格 | https://opendata.judicial.gov.tw/api/Newses/42/file | HTTP 200 PDF（114.08.22 版） | 以平臺帳密換 Token（6 小時）；**只在每日 00:00–06:00 提供服務**；同一 jid 再取得須覆蓋；官方回覆「查無資料…已從系統移除」時**必須刪除**本地內容；每月 15 日重新打包月檔 | CONFIRMED |
| data.judicial.gov.tw | https://data.judicial.gov.tw/ | HTTP 403（從 box） | — | NOT VERIFIED |
| 裁判書查詢系統 | https://judgment.judicial.gov.tw/ | HTTP 503，內容為 bot-defense「Request Rejected」（從 box） | 不建議自動爬取 | BLOCKED（自動存取被拒）；人工查詢不受影響 |
| data.gov.tw「司法院各級法院-最新裁判書」 | https://data.gov.tw/datasets/history/94184 | HTTP 200；頁面標示「資料集已下架，此為歷史資料留存」；授權 OGDL 第1版；註明須符合個人資料保護規定 | 已下架 | CONFIRMED |
| 憲法法庭 | https://cons.judicial.gov.tw/ | HTTP 200 | 批次下載／開放資料 NOT VERIFIED | CONFIRMED（可連線） |
| 財政部各稅法令函釋檢索 | https://ttc.mof.gov.tw/ | HTTP 200 | 授權與批次方式 NOT VERIFIED | CONFIRMED（可連線） |
| 勞動部勞動法令查詢系統 | https://laws.mol.gov.tw/ | HTTP 200 | 授權與批次方式 NOT VERIFIED | CONFIRMED（可連線） |
| 經濟部主管法規查詢系統 | https://law.moea.gov.tw/ | HTTP 200 | 授權與批次方式 NOT VERIFIED | CONFIRMED（可連線） |
| 行政院 | https://www.ey.gov.tw/ | HTTP 200 | 新聞稿 RSS 位址 NOT VERIFIED | CONFIRMED（可連線） |
| 中央社 RSS 說明 | https://www.cna.com.tw/about/rss.aspx | HTTP 200 | 使用條件 NOT VERIFIED；新聞內容有著作權，預設只存標題、摘要、連結 | CONFIRMED（可連線） |
| 總統府公報 | https://gazette.nat.gov.tw/ | 從 box 連線失敗（HTTP 000） | — | NOT VERIFIED |

法律依據備註：著作權法第 9 條規定憲法、法律、命令、公文、中央或地方機關就前三款所列作成之翻譯物或編輯物、法官審理案件製作之裁判書等不得為著作權標的（條文內容依一般法律知識引用，本次未重新下載條文核對 → NOT VERIFIED）。新聞報導、評論、民間網站整理內容**不適用**此條，必須保留來源連結與授權資訊，且不保存全文，除非授權允許。

---

## 5. 分批匯入容量估算

### 5.1 官方開放資料實際內容（CONFIRMED，2026-12-19 下載解析）

| 資料檔 | 法規數 | 其中廢止 | 條文（ArticleType=A）數 | 條文 UTF-8 位元組 平均／中位 | 條文文字合計 | 沿革文字合計 | 資料更新日期 |
|---|---|---|---|---|---|---|---|
| ChLaw.json（法律） | 1,351 | 322 | 47,385 | 366 / 236 B | 17.33 MB | 1.36 MB | 2026/12/11 |
| ChOrder.json（命令） | 10,462 | 3,208 | 174,850 | 410 / 240 B | 71.76 MB | 7.98 MB | 2026/12/11 |

其他觀察（CONFIRMED）：
- 法律檔含 9 筆位階「憲法」、1,342 筆「法律」；民法 1,439 條、民事訴訟法 800 條、刑事訴訟法 712 條、公司法 534 條。
- 條號中「之」以連字號表示，例如「第 6-1 條」，共 3,410 條（法律檔）。
- `LawEffectiveDate` 在法律檔只有 97 筆有值，其餘空白 → 生效日常需由沿革文字判斷，無法判斷時必須標 unknown。
- 開放資料檔**只含現行版本 + 沿革文字**，不含歷史版本條文全文。

### 5.2 每筆儲存量估算

基準（CONFIRMED）：既有 `dark_star_legal_sections` 143 列，總大小 581,632 B → 平均每列約 **4,067 B**（含 heap、TOAST、4 個 btree、1 個 GIN）。樣本是簡體憲法條文，平均 106 字。

| 資料類型 | 估算依據 | 每筆估計 | 狀態 |
|---|---|---|---|
| 法規條文（含版本、索引、tsvector） | 既有 sections 每列 4,067 B；新表欄位較多，取 1.0–1.5 倍 | 約 4–6 KB | REQUIRES TEST |
| 法規主檔 + 版本 | 每部法規約 1 主檔 + 1 現行版本，沿革文字平均約 0.8 KB | 每部約 3–5 KB | REQUIRES TEST |
| 歷史版本 | 每個歷史版本 = 1 版本列 + 該版本全部條文 | 視版本條文數 | REQUIRES TEST |
| 裁判 | 未取得樣本（API 需帳號） | 未估算具體數字 | NOT VERIFIED |
| 新聞 | 只存標題、摘要、連結、授權，全文不存 | 估 1–3 KB | REQUIRES TEST |

### 5.3 情境估算（以每條 4–6 KB 計）

| 情境 | 條文數 | 估計增加 | 匯入後 DB 估計 | 狀態 |
|---|---|---|---|---|
| 現行「法律」全部（含廢止） | 47,385 | 約 190–285 MB | 約 1.77–1.87 GB | REQUIRES TEST |
| 現行「法律」＋「命令」全部 | 222,235 | 約 890 MB–1.33 GB | 約 2.47–2.92 GB | REQUIRES TEST |
| 再加歷史版本 | 未知 | 未知 | 未知 | NOT VERIFIED |
| 裁判全文 | 未知 | 未知 | 未知 | NOT VERIFIED |

即使法律＋命令全部匯入，估計仍低於 5 GB 警示門檻（約 3.4 GB 餘裕），但會吃掉其中約 1/4 到 2/5。**建議第一批只匯入「法律」層級**，命令與歷史版本分批評估。

### 5.4 分批、保存與分層規則（提案，未執行）

1. 每批最多 500–1,000 條條文（或單一法規一部），單筆交易，失敗寫入 `ai_lawyer_import_failures`，以 `cursor_state` 續傳。
2. 下載整包 → 計算 SHA-256 → 若與上次完成批次相同則整批略過（`ai_lawyer_import_batches_done_sha_uidx`）。
3. 每部法規以全文 SHA-256 判斷是否變更；未變更不寫入。
4. 匯入時段避開健康檢查與尖峰；每批之間暫停，觀察 `pg_database_size` 與錯誤日誌。
5. 原始 ZIP/JSON 不存入 Postgres；如需保存，放 repo 或 Storage（Storage 目前約 39 MB）。
6. 裁判：優先保存案號、法院、日期、案由、摘要與來源連結；全文依容量再決定。官方通知移除的裁判必須標記 `is_removed=true` 並清空全文。
7. 新聞：只保存標題、摘要、原文連結、發布時間、授權；`full_text_allowed=false` 時資料庫 CHECK 禁止寫入全文。
8. 每批匯入前後記錄 `pg_database_size`，超過 4.5 GB 即停止並回報。

---

## 6. Steps 1–3 更新（2026-12-19 臺北時間）

### 6.1 PR #157 對照

- PR #157 `feat/ai-lawyer-data-contracts`（draft，base 為 `feat/ai-lawyer-bot03-reasoning`）新增 `modules/ai-lawyer/data-layer/core/legal-data-contract.mjs`（CONFIRMED，唯讀檢視）。
- PR #157 的紀錄欄位：record_id、source_id、layer、jurisdiction、document_type、title、citation、source_url、published_at、retrieved_at、effective_from、effective_to、version_label、license_status、verification_status、content_sha256。
- PR #157 生效區間為半開區間 `[effective_from, effective_to)`；同一 (source_id, jurisdiction, version_label, document_type) 出現不同雜湊時丟出 `VERSION_COLLISION`；多重命中時丟出 `AMBIGUOUS_EFFECTIVE_VERSION`（CONFIRMED）。
- **狀態字串不一致**：PR #157 使用 `VERIFIED / NOT_VERIFIED / REQUIRES_REVIEW / REJECTED`（4 種）；架構文件第三章寫 `VERIFIED / NOT_VERIFIED / REQUIRES_REVIEW / BLOCKED`；本次指示要求 5 種 `CONFIRMED / NOT VERIFIED / REQUIRES REVIEW / REJECTED / PENDING`。本分支依本次指示採用 5 種，並在 view 提供 `verification_status_pr157` 對照欄位（PENDING 對照為 NULL）。統一規則需 Bot 01 決定（NOT VERIFIED）。
- 第四章「20 欄位」與第十章「5 種狀態」的原文，在 repo 的 `AI-LAWYER-THREE-LAYER-ARCHITECTURE.md` 中找不到相同編號內容（該文件第四章是版本模型，第十章在施工計畫中是驗收門檻）。20 欄位清單依本次指示採用（NOT VERIFIED：未找到原始章節出處）。

### 6.2 Schema 修訂

- 新增 `ai_lawyer_legal_records`：直接具備 20 個標準欄位，另有 layer、content_text、supersedes_record_id、interval_basis、has_transitional_rules、record_status。
- 新增 `ai_lawyer_version_conflicts`：記錄同版本不同雜湊、同 record_id 不同雜湊、重複同雜湊。
- 新增 3 個觸發程序：插入前衝突攔截、更新時不可變欄位保護、刪除禁止。
- 新增 view `ai_lawyer_legal_records_v` 與函式 `ai_lawyer_legal_record_at`。
- `ai_lawyer_statute_versions` 新增 generated 欄位 `effective_from`（= valid_from）與 `effective_to`（= valid_to + 1，半開區間）；point-in-time 函式改為 `as_of < effective_to`。
- down.sql 已加入上述所有新物件的 DROP。

### 6.3 本機 Postgres 實測

在 box 上安裝 PostgreSQL 17.12，建立只含 5 張既有表「空殼」的本機資料庫（不是 Supabase）：
- up.sql 執行成功；重複執行成功（冪等）。
- 追加新版本後舊版本內容不變；同版本同雜湊略過；同版本不同雜湊、同 record_id 不同雜湊皆略過並寫入衝突表，原紀錄改為 REQUIRES REVIEW / halted_conflict。
- 修改內容、雜湊、effective_from 被拒絕；刪除被拒絕；`VERIFIED` 狀態被 CHECK 拒絕；CONFIRMED 缺少查證者被拒絕。
- point-in-time：邊界日、找不到、日期缺漏、重疊、過渡條款未知／存在、其他版本日期未知，結果皆符合設計。
- anon 可讀 legal_records 與 view，讀寫衝突表被拒，寫入 legal_records 被拒。
- down.sql 執行後 ai_lawyer 表、view、函式皆為 0，5 張空殼既有表仍在；down 重複執行成功。
- 以上為本機結果（CONFIRMED，本機）；Supabase 第一基地未套用，正式環境行為 REQUIRES TEST。

### 6.4 離線核心模組

- `modules/ai-lawyer/data/core/versioning-core.mjs`
- `modules/ai-lawyer/data/tests/versioning-core.test.mjs`
- 執行：`node --test modules/ai-lawyer/data/tests/versioning-core.test.mjs`

### 6.5 Edge Function 備份

- `data/ai-lawyer/edge-function-backups/legal-research-v29/index.ts`
- `data/ai-lawyer/edge-function-backups/dark-star-legal-ingest-v30/index.ts`、`deno.json`
- `data/ai-lawyer/edge-function-backups/MANIFEST.json`

---

## Wave 2（步驟 4–6）新增內容 — Bot 02

> 狀態：全部只在分支 `feat/ai-lawyer-bot02-data`；migration 未套用到 Supabase；Edge Function 草稿未部署。

### Bot 01 規格裁定（CONFIRMED）
- 驗證狀態全專案統一為 5 種含空格字串：`CONFIRMED`、`NOT VERIFIED`、`REQUIRES REVIEW`、`REJECTED`、`PENDING`。view 保留 `verification_status_pr157` 對照欄位。
- 生效區間全專案統一為半開 `[effective_from, effective_to)`：`effective_from <= as_of_date < effective_to`；`effective_to` 為空表示開放。
- `ingestion_status` 依 Bot 01 `legal-version.schema.json` 改為 `PENDING`、`INGESTED`、`SKIPPED_DUPLICATE`、`HALTED_VERSION_CONFLICT`、`REJECTED`。
- 同版本不同 SHA-256：寫入 `ai_lawyer_version_conflicts`，新內容以 `record_status='QUARANTINED'`、`verification_status='REQUIRES REVIEW'`、`ingestion_status='HALTED_VERSION_CONFLICT'` 隔離保存；**既有紀錄不修改**。版本唯一索引排除隔離副本。時點查詢排除 `RETRACTED` 與 `QUARANTINED`。

### 檔案
| 路徑 | 說明 |
|---|---|
| `modules/ai-lawyer/data/ingest/moj-statute-parser.mjs` | 全國法規資料庫 OpenAPI ChLaw.json 解析：條（含 `第 6-1 條`）、項、款、目；重組後與原文比對（lossless） |
| `modules/ai-lawyer/data/ingest/standardize-moj.mjs` | 轉成標準 20 欄位；SHA-256；`license_status=OPEN_LICENSE`（政府資料開放授權條款第 1 版）；未知生效日保持 null |
| `modules/ai-lawyer/data/ingest/dry-run-moj.mjs` | 產生本機 JSON / SQL；`--pg` 只允許本機 Unix socket 的 PostgreSQL，拒絕 Supabase 與任何 TCP 主機；預設交易結束 ROLLBACK |
| `modules/ai-lawyer/data/edge-functions-draft/legal-research/` | 以 legal-research v29 為基準的 11 路由分流草稿（未部署） |
| `modules/ai-lawyer/data/edge-functions-draft/dark-star-legal-ingest/` | 以 dark-star-legal-ingest v30 為基準，新增 3 個 `ai_lawyer_*` mode 草稿（未部署） |
| `modules/ai-lawyer/data/parsers/judgment-parser.mjs` | 司法院開放資料 JSON、使用者上傳 TXT / PDF 裁判解析 |
| `modules/ai-lawyer/data/tests/` | `node --test tests/*.test.mjs` |

### 執行本機 dry-run
```bash
node modules/ai-lawyer/data/ingest/dry-run-moj.mjs --input /path/ChLaw.json --laws 中華民國刑法,勞動基準法 --out-json /tmp/moj.json
PGHOST=/workspace/bot02-ai-lawyer/pg PGPORT=55432 PGUSER=postgres \
  node modules/ai-lawyer/data/ingest/dry-run-moj.mjs --input /path/ChLaw.json --laws 中華民國刑法,勞動基準法 --pg
```
原始 ChLaw.json（多 MB）不提交到 git。

### 生效日的處理
- MOJ OpenAPI 的 `LawEffectiveDate` 多數為空白，部分為 `99991231`，且可能只描述部分條文；因此不把它當作整部法規的 `effective_from`，未知一律保持 null。
- 真實 MOJ 法規在時點查詢會回 `NOT VERIFIED / EFFECTIVE_DATE_UNKNOWN`，這是誠實結果。半開區間邊界另以本機測試列（明確標記 `local_test_fixture`，非法規原文）驗證。

### 裁判來源限制
- 自動化公開擷取 `judgment.judicial.gov.tw`：**BLOCKED**（bot-defense HTTP 503「Request Rejected」；司法院裁判書開放 API 需申請帳號，且僅每日 00:00–06:00 服務）。不得繞過防機器人機制。
- 司法院 API 規格（114.08.22）JDoc 輸出欄位：`ATTACHMENTS`、`JFULLX{JFULLTYPE,JFULLCONTENT,JFULLPDF}`、`JID`、`JYEAR`、`JCASE`、`JNO`、`JDATE`、`JTITLE`。規格範例中沒有 `JFULL` 欄位；解析器仍接受 `JFULL` 字串以相容其他匯出格式（`JFULL` 對應 NOT VERIFIED）。
- `JDATE` 在規格範例為西元 8 碼（如 `20210831`）。
- 使用者上傳裁判：`verification_status` 為 `PENDING`，缺少法院、字號、日期或主文時為 `REQUIRES REVIEW`；不會自動標為 `CONFIRMED`。

---

## Wave 3 新增內容 — Bot 02

> 全部只在分支 `feat/ai-lawyer-bot02-data`；migration 未套用到 Supabase；沒有部署。

| 路徑 | 說明 |
|---|---|
| `modules/ai-lawyer/data/query/statute-search.mjs` | 繁中條號雙向正規化（中文數字至千位、之X、項／款／目／前段等後綴）、關鍵字與條號搜尋（排除 RETRACTED / QUARANTINED）、`diffStatuteVersions`、`verifyStatuteCitation` |
| `modules/ai-lawyer/data/case-memory/case-memory-store.mjs` | 第三層案件記憶：記憶體版與本機 PostgreSQL 版（只允許 Unix socket）；case_id + user_id 雙重隔離；證據三層升級需使用者確認 |
| `data/ai-lawyer/migrations/002_ai_lawyer_search_indexes.{up,down}.sql` | 搜尋索引與 `ai_lawyer_searchable_records_v` 檢視；不依賴 pg_trgm；不改 RLS |
| `data/ai-lawyer/migrations/003_ai_lawyer_case_memory.{up,down}.sql` | 案件、案件事實、三層證據、六輪攻防、引用稽核；RLS 僅 TO authenticated，`(select auth.uid()) = user_id` 加案件擁有者檢查 |
| `modules/ai-lawyer/data/docs/SIX_CODES_CAPACITY_REPORT.md` | 六法本機 PG 17.12 dry-run 與容量報告 |

### 契約對齊（CONFIRMED，來源 origin/feat/ai-lawyer-step1-3-integration）
- `three-layer-knowledge.schema.json` CaseMemoryRecord：`owner_id` 對應 auth.uid()。003 以 `user_id` 保存擁有者，並提供 `owner_id` 產生欄位（= user_id）。
- `reasoning-and-debate.schema.json` DebateRound：round 1–6、name、input、output、citations、revision_reason、execution_status；第 5 輪 revision_reason 必填。六輪名稱：正方主張、反方攻擊、法院角度審查、證據重新檢查、策略修正、最終整合。
- Bot 04 三層證據：DISPLAY_IMAGE → OCR_RESULT → CONFIRMED_EVIDENCE；只有使用者明確確認才可成為 CONFIRMED_EVIDENCE。
