# AIVAULT AI LAWYER — Step 4 部署與回滾作業手冊（Runbook）

> **本文件只是文件，沒有執行過任何步驟。**
> 所有步驟都必須等到 **開創者明確授權** 後，才可以由授權人員逐項執行。
> 適用專案：第一基地 Supabase `clcddygkaaqqtsbswgdf`。
> 分支：`feat/ai-lawyer-bot02-data`（Bot 02）。

---

## 0. 不可違反的原則

- [ ] **Base 2（`homework-helper` / `svtkpdmqemidlasowqew`）絕對不可碰**：不連線、不查詢、不修改。
- [ ] **$0 成本**：不升級方案、不購買 add-on、不啟用付費運算、不呼叫付費 API。
- [ ] **不得停用 RLS**：任何 `disable row level security` 都禁止；發現 RLS 未啟用就停止並回報。
- [ ] **只更新既有 Edge Function**（`legal-research`、`dark-star-legal-ingest`），**絕不新建 Edge Function**（第一基地已有 107 個，超過 100 個上限）。
- [ ] 不修改 `dark_star_legal_*` 既有資料表與資料；不動暗星、曙光、天衡、協作池。
- [ ] 不在任何檔案、指令紀錄或回報中寫入密碼、API key、service role key、JWT。連線資訊只用執行當下的環境變數或安全輸入。
- [ ] 每一步都記錄時間（Asia/Taipei）、執行人、輸出結果；任何一步不符預期就 **停止**，不要繼續下一步。

---

## 1. 事前唯讀檢查（Pre-flight，只讀）

全部使用 **唯讀查詢**。任何一項不符合門檻就停止，回報開創者。

### 1.1 資料庫大小（門檻 5 GB）

```sql
select pg_database_size(current_database()) as bytes,
       pg_size_pretty(pg_database_size(current_database())) as size;
```

- [ ] 記錄數值。參考基準（Wave 3 唯讀量測）：1,660,832,915 bytes（約 1,583.9 MB）。
- [ ] 若 ≥ 5 GB（5,368,709,120 bytes）→ **停止**。
- [ ] 若 ≥ 4.5 GB（4,831,838,208 bytes）→ 不進行匯入，回報開創者。

### 1.2 連線數（`max_connections = 60`）

```sql
show max_connections;
select count(*) as total,
       count(*) filter (where state = 'active') as active,
       count(*) filter (where state = 'idle') as idle
from pg_stat_activity;
```

- [ ] 確認 `max_connections` 仍為 60（若不同，以實際值為準並記錄）。
- [ ] 若總連線數超過上限的 70%（約 42）→ 等到離峰再執行，或停止回報。

### 1.3 快取命中率與錯誤紀錄

```sql
select round(100.0 * sum(blks_hit) / nullif(sum(blks_hit) + sum(blks_read), 0), 2) as cache_hit_pct
from pg_stat_database
where datname = current_database();
```

- [ ] 記錄快取命中率（一般應接近或高於 99%；明顯偏低時先回報）。
- [ ] 在 Supabase Dashboard 的 Logs（Postgres / API / Edge Functions）檢查最近 24 小時是否有持續錯誤；有異常就先回報。

### 1.4 Edge Function 數量（上限 100）

- [ ] 以唯讀方式列出 Edge Functions 並記錄數量（先前紀錄：107 個）。
- [ ] 確認 `legal-research` 與 `dark-star-legal-ingest` 存在，並記錄目前版本號（備份時：v29、v30）。
- [ ] 因為數量已超過 100，**只能更新既有函式**。

### 1.5 既有資料基準筆數

```sql
select 'dark_star_legal_sources' as t, count(*) from public.dark_star_legal_sources
union all
select 'dark_star_legal_sections', count(*) from public.dark_star_legal_sections;

select table_name from information_schema.tables
where table_schema = 'public' and table_name like 'ai_lawyer_%'
order by 1;
```

- [ ] 記錄基準：先前唯讀量測為 sources 11 筆、sections 143 筆；以執行當下的數值為準。
- [ ] 確認 `ai_lawyer_*` 資料表目前是否存在（先前為 0）。若已存在，先比對結構，不要直接套用。

### 1.6 程式碼與檔案完整性

- [ ] 確認要部署的 commit SHA，並確認只包含 `modules/ai-lawyer/data/` 與 `data/ai-lawyer/` 底下的新增檔案。
- [ ] 計算 6 個 migration 檔的 SHA-256 並記錄：

```bash
sha256sum data/ai-lawyer/migrations/00*.sql   # 應有 8 個檔案（001–004 的 up 與 down）
```

---

## 2. Migration 套用順序與套用後驗證

### 2.1 套用順序：001 → 002 → 003 → 004

- [ ] `data/ai-lawyer/migrations/001_ai_lawyer_schema_extension.up.sql`
- [ ] `data/ai-lawyer/migrations/002_ai_lawyer_search_indexes.up.sql`
- [ ] `data/ai-lawyer/migrations/003_ai_lawyer_case_memory.up.sql`
- [ ] `data/ai-lawyer/migrations/004_ai_lawyer_reasoning_audit_snapshots.up.sql`（Wave 5 新增：不可變推理稽核快照）

每個檔案各自在一個交易中執行；任何錯誤就停止，不要跳過。建議先在本機 PostgreSQL 17 以相同檔案完整演練一次（含 down）。

### 2.2 套用後驗證

**（a）所有 `ai_lawyer_*` 資料表都已啟用 RLS**

```sql
select c.relname, c.relrowsecurity, c.relforcerowsecurity
from pg_class c join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public' and c.relkind = 'r' and c.relname like 'ai_lawyer_%'
order by 1;
```

- [ ] 每一列 `relrowsecurity` 都必須是 `t`。只要有一個是 `f` → 停止並回滾，**不得用停用 RLS 的方式處理**。

**（b）RLS 政策存在**

```sql
select tablename, policyname, roles, cmd
from pg_policies
where schemaname = 'public' and tablename like 'ai_lawyer_%'
order by 1, 2;
```

**（c）`dark_star_legal_*` 沒有任何變動**

```sql
select 'dark_star_legal_sources' as t, count(*) from public.dark_star_legal_sources
union all
select 'dark_star_legal_sections', count(*) from public.dark_star_legal_sections;
```

- [ ] 筆數必須與 1.5 的基準完全相同。

**（d）檢視表必須是 `security_invoker`**

```sql
select c.relname, c.reloptions
from pg_class c join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public' and c.relkind = 'v' and c.relname like 'ai_lawyer_%'
order by 1;
```

- [ ] `ai_lawyer_searchable_records_v`、`ai_lawyer_current_articles_v`、`ai_lawyer_legal_records_v` 的 `reloptions` 必須包含 `security_invoker=true`。

**（e）資料庫大小再次確認**

- [ ] 重跑 1.1，確認仍低於 4.5 GB。


**（f）資料表數量**

```sql
select count(*) as ai_lawyer_tables
from pg_class c join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public' and c.relkind = 'r' and c.relname like 'ai_lawyer_%';
```

- [ ] 預期 21 張 `ai_lawyer_*` 資料表（本機 PostgreSQL 17.12 驗證值），且全部啟用 RLS。

**（g）`ai_lawyer_reasoning_audit_snapshots` 不可變性（004）**

```sql
-- RLS 已啟用
select relrowsecurity from pg_class where oid = 'public.ai_lawyer_reasoning_audit_snapshots'::regclass;

-- 只有 SELECT 與 INSERT 政策
select policyname, cmd, roles from pg_policies
where schemaname = 'public' and tablename = 'ai_lawyer_reasoning_audit_snapshots' order by cmd;

-- authenticated 只有 SELECT、INSERT 權限
select privilege_type from information_schema.role_table_grants
where table_schema = 'public' and table_name = 'ai_lawyer_reasoning_audit_snapshots' and grantee = 'authenticated'
order by 1;

-- 不可變觸發器存在（BEFORE UPDATE OR DELETE）
select tgname, pg_get_triggerdef(oid) from pg_trigger
where tgrelid = 'public.ai_lawyer_reasoning_audit_snapshots'::regclass and not tgisinternal;

-- 複合外鍵 (case_id, user_id)
select conname, pg_get_constraintdef(oid) from pg_constraint
where conrelid = 'public.ai_lawyer_reasoning_audit_snapshots'::regclass and contype = 'f';
```

- [ ] `relrowsecurity` 為 `t`；政策只有 `SELECT`、`INSERT`；`authenticated` 權限只有 `SELECT`、`INSERT`。
- [ ] 觸發器 `ai_lawyer_reasoning_audit_snapshots_immutable` 存在。
- [ ] 外鍵為 `FOREIGN KEY (case_id, user_id) REFERENCES ai_lawyer_cases(id, user_id)`。
- [ ] 不要在正式環境用真實資料測試 UPDATE／DELETE；不可變行為已在本機 PostgreSQL 17.12 驗證（authenticated 無權限，擁有者會收到 `AI_LAWYER_IMMUTABLE_AUDIT_SNAPSHOT`）。

---

## 3. 六法分批匯入設定

- [ ] 來源：法務部全國法規資料庫開放資料 `ChLaw.json`（記錄檔案 SHA-256 與 UpdateDate）。
- [ ] 範圍：民法、中華民國刑法、民事訴訟法、刑事訴訟法、行政程序法、勞動基準法（共 3,647 條條文、325 個章節；含章節列共 3,972 列）。
- [ ] 批次大小：**每批 500–1,000 條條文**，或 **每批 1 部法規**。
- [ ] 批次之間暫停／節流（例如每批間隔數秒），並在每批後檢查連線數。
- [ ] **中止門檻**：每批之前執行 `select pg_database_size(current_database());`，若 ≥ 4.5 GB（4,831,838,208 bytes）立即中止。
- [ ] **SHA-256 冪等**：相同內容重複匯入必須得到 `SKIPPED_DUPLICATE`，不得新增重複版本。第一輪完成後，用同一份資料再跑一次，確認新增筆數為 0。
- [ ] **版本衝突即停止**：出現 `HALTED_VERSION_CONFLICT` 時停止後續批次，保留原紀錄（衝突列會被隔離，不修改既有紀錄），回報人工處理。
- [ ] 施行日期：`effective_from` 只能填入經人工對照總統府公報確認的日期。`modules/ai-lawyer/data/ingest/effective-date-resolver.mjs` 的結果一律是 `NOT VERIFIED`；無法確定時維持 `effective_from = null` 並記錄 `EFFECTIVE_DATE_UNKNOWN`。
- [ ] 匯入後核對：6 部法規、各法規條文數（民法 1,439、刑法 422、民事訴訟法 800、刑事訴訟法 712、行政程序法 176、勞動基準法 98）。

---

## 4. Edge Function 更新流程

### 4.1 更新前 SHA-256 比對備份

```bash
cd data/ai-lawyer/edge-function-backups
sha256sum legal-research-v29/index.ts \
          dark-star-legal-ingest-v30/index.ts \
          dark-star-legal-ingest-v30/deno.json
cat MANIFEST.json
```

預期值（MANIFEST.json）：

| 檔案 | SHA-256 |
|---|---|
| legal-research-v29/index.ts | `97d1c4a17d5b8c312563602808114be17bf3ac02b1cdfb660eb568211751effa` |
| dark-star-legal-ingest-v30/index.ts | `3828703af43a603383d371f55a9a34a80bd7b43a1bd7a8a48575bd312946787d` |
| dark-star-legal-ingest-v30/deno.json | `e198b6d3f07df274de96aae3d84126ce632eefdb5c60d09f8985294f7444b080` |

- [ ] 三個雜湊都必須相符。
- [ ] 重新以唯讀方式取得目前線上版本，確認仍是 legal-research v29、dark-star-legal-ingest v30，且內容與備份一致。若線上版本已被別人更新 → 停止，重新備份並回報。
- [ ] 確認是 **更新既有函式**，不是建立新函式。

### 4.2 更新

- [ ] 只部署 `modules/ai-lawyer/data/edge-functions-draft/` 中經審查的版本（草稿內含 `route-handler.mjs` 等相依檔，部署包必須完整）。
- [ ] 保留原本的 `verify_jwt` 設定（備份時：legal-research `false`、dark-star-legal-ingest `true`）。

### 4.3 向後相容煙霧測試（v29／v30 舊呼叫端）

- [ ] 對 `legal-research` 送出 **沒有 `route`** 的舊請求（POST 空物件、非 JSON、GET、OPTIONS、一般查詢），回應狀態碼與內容必須與 v29 相同。
- [ ] 對 `dark-star-legal-ingest` 送出舊格式請求，確認行為與 v30 相同。
- [ ] 新路由：未登入呼叫 7 條需登入路由必須回 401；未注入推理處理器時回 501；公開搜尋路由帶入機密欄位必須回 400。
- [ ] 煙霧測試不得寫入正式案件資料。

---

## 5. 回滾步驟

### 5.1 回滾 Edge Function

- [ ] 以備份檔重新部署既有函式：
  - `data/ai-lawyer/edge-function-backups/legal-research-v29/`
  - `data/ai-lawyer/edge-function-backups/dark-star-legal-ingest-v30/`
- [ ] 部署前再次比對 4.1 的 SHA-256。
- [ ] 重跑 4.3 的舊呼叫端測試，確認與 v29／v30 相同。

### 5.2 回滾 Migration：004 → 003 → 002 → 001

> 注意：down 檔會刪除 `ai_lawyer_*` 資料表，**其中的資料會一併消失**。若已匯入資料且需要保留，先經開創者同意後匯出備份。

- [ ] `data/ai-lawyer/migrations/004_ai_lawyer_reasoning_audit_snapshots.down.sql`（必須先於 003：004 以複合外鍵參照 `ai_lawyer_cases`）
- [ ] `data/ai-lawyer/migrations/003_ai_lawyer_case_memory.down.sql`
- [ ] `data/ai-lawyer/migrations/002_ai_lawyer_search_indexes.down.sql`
- [ ] `data/ai-lawyer/migrations/001_ai_lawyer_schema_extension.down.sql`

### 5.3 回滾後驗證

```sql
select count(*) as ai_lawyer_tables
from information_schema.tables
where table_schema = 'public' and table_name like 'ai_lawyer_%';

select count(*) as ai_lawyer_views
from pg_views where schemaname = 'public' and viewname like 'ai_lawyer_%';

select 'dark_star_legal_sources' as t, count(*) from public.dark_star_legal_sources
union all
select 'dark_star_legal_sections', count(*) from public.dark_star_legal_sections;

select pg_size_pretty(pg_database_size(current_database()));
```

- [ ] `ai_lawyer_*` 資料表與檢視表數量回到 0。
- [ ] `dark_star_legal_*` 筆數與 1.5 基準相同。
- [ ] Edge Function 版本回到 v29／v30。
- [ ] 檢查 Logs 沒有新增錯誤。

---

## 6. 再次提醒

- **Base 2（`homework-helper`）嚴格禁止碰觸。**
- **維持 $0 成本政策。**
- **任何情況都不得停用 RLS。**
- 本手冊的所有步驟都需要 **開創者明確授權** 才能執行。

---

## 7. 本機限定增量同步 dry-run（不上正式環境）

- [ ] `modules/ai-lawyer/data/ingest/apply-incremental-dry-run.mjs` 只允許本機 Unix socket PostgreSQL；Supabase 主機、TCP 主機、遠端 `DATABASE_URL` 一律拒絕（`REFUSED_NON_LOCAL_DB`，結束碼 3）。
- [ ] 預設在交易內套用後 ROLLBACK；只有 `--commit` 才保留，而且只能對本機測試資料庫使用。

```bash
PGHOST=/workspace/bot02-ai-lawyer/pg PGPORT=55432 PGUSER=postgres PGDATABASE=<本機測試資料庫> \
  node modules/ai-lawyer/data/ingest/apply-incremental-dry-run.mjs \
  --baseline baseline.json --incoming incoming.json --pg --baseline-from 2020-01-01 \
  --json-out /tmp/sync-plan.json --md-out /tmp/sync-plan.md
```
