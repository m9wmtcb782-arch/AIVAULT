# Phase 1A Stage 2 呼叫點稽核

## 1. 掃描範圍與基準

- 基準：`origin/main` commit `a758e40e4c7c274bc44b5675860ee3b4f6c0f869`。
- 方式：唯讀 `git grep`，掃描該 commit 的全部文字檔。
- 關鍵字：`darkstar_normalize_compute_capability`、`darkstar_rank_compute_nodes`。
- 本稽核沒有修改 `origin/main`，也沒有連線資料庫或部署。
- 命中共 19 行。以下行號都來自 `origin/main`。

## 2. 精確呼叫點與定義清冊

### SQL 定義與授權

| 檔案 | 行號 | 摘要 | 分類 |
|---|---:|---|---|
| `supabase/migrations/20261007_darkstar_compute_capability_v1.sql` | 12 | `create or replace function public.darkstar_normalize_compute_capability(` | 定義 |
| 同上 | 64 | `revoke execute ... darkstar_normalize_compute_capability(...) from public, anon` | 授權 |
| 同上 | 65 | `grant execute ... darkstar_normalize_compute_capability(...) to authenticated` | 授權 |
| 同上 | 67 | `create or replace function public.darkstar_rank_compute_nodes(` | 定義 |
| 同上 | 85 | rank 函式內部呼叫 `public.darkstar_normalize_compute_capability(` | SQL 內部呼叫，不是外部執行期呼叫點 |
| 同上 | 129 | `revoke execute ... darkstar_rank_compute_nodes(jsonb) from public, anon` | 授權 |
| 同上 | 130 | `grant execute ... darkstar_rank_compute_nodes(jsonb) to authenticated` | 授權 |
| `supabase/schema/public-schema-20261014.json` | 46028 | `"proname": "darkstar_normalize_compute_capability"` | schema 快照中的定義紀錄 |
| 同上 | 46032 | `"proname": "darkstar_rank_compute_nodes"` | schema 快照中的定義紀錄 |

### Edge Functions

| 檔案 | 行號 | 摘要 | 分類 |
|---|---:|---|---|
| `supabase/functions/aivault-compute-coordinator/index.ts` | 37 | `db.rpc("darkstar_normalize_compute_capability", {` | 實際執行期呼叫點 |

`origin/main` 的 Edge Functions 沒有 `darkstar_rank_compute_nodes` 的呼叫。

### 前端 JS 與 HTML

`origin/main` 的 `*.html` 與 `*.js` 沒有這兩個名稱。前端呼叫點：0。

### 備份、盤點、測試

| 檔案 | 行號 | 摘要 | 分類 |
|---|---:|---|---|
| `backups/compute-pool/coordinator-v16.ts` | 32 | `db.rpc("darkstar_normalize_compute_capability", {` | 備份副本中的呼叫，不是目前線上入口 |
| `services/nervous-system/inventory/base1-inventory.json` | 3764 | `"rpc:darkstar_normalize_compute_capability"` | 盤點紀錄，`wired: false` |
| 同上 | 5958 | `"rpc:darkstar_normalize_compute_capability"` | 盤點紀錄，`wired: true` |
| `services/nervous-system/inventory/base2-inventory.json` | 3505 | `"rpc:darkstar_normalize_compute_capability"` | 盤點紀錄，`wired: false` |
| 同上 | 5231 | `"rpc:darkstar_normalize_compute_capability"` | 盤點紀錄，`wired: true` |
| `tests/compute-pool-coordinator.test.mjs` | 18 | mock `rpc`，名稱等於 `darkstar_normalize_compute_capability` 時回傳假資料 | 離線測試替身 |
| `tests/tensor-pipeline.test.mjs` | 28 | mock `rpc`，名稱等於 `darkstar_normalize_compute_capability` 時回傳 `{}` | 離線測試替身 |

### 計數

| 名稱 | SQL 定義／授權／內部呼叫 | Edge Functions 執行期呼叫 | 前端 | 備份／盤點／測試 |
|---|---:|---:|---:|---:|
| `darkstar_normalize_compute_capability` | 5（定義 1、授權 2、rank 內部呼叫 1、schema 快照 1） | 1 | 0 | 7（備份 1、盤點 4、測試 2） |
| `darkstar_rank_compute_nodes` | 4（定義 1、授權 2、schema 快照 1） | 0 | 0 | 0 |

## 3. 建議 Stage 2 切換順序

以下每一步都須開創者明示核准後才可執行。本文件只是建議，沒有執行任何切換。

1. Stage 1 雙版本並存驗證：保留 v1，另以草案 v2 在離線或非正式環境比對結果。狀態：REQUIRES TEST。
2. Edge Function 呼叫點切換：目前唯一執行期呼叫是 `supabase/functions/aivault-compute-coordinator/index.ts:37` 的 normalize。先改這一處，並保留可立即改回 v1 的方式。
3. `darkstar_rank_compute_nodes`：`origin/main` 沒有找到 Edge Function 或前端呼叫點。若之後要切換，應先確認資料庫內或其他未納入儲存庫的呼叫者。狀態：NOT VERIFIED（儲存庫外的呼叫者）。
4. 前端／管理介面：`origin/main` 沒有這兩個名稱，暫無前端切換點。
5. 舊版觀察期與封存：確認新版本穩定後，再由開創者決定是否封存 v1。不要先刪除舊函式。

## 4. 切換回滾步驟

目標：單步切回舊版，不遺失資料、不重建資料庫、不新增 Edge Function。

1. 若只改了 Edge Function 的 RPC 名稱或參數，把 `supabase/functions/aivault-compute-coordinator/index.ts` 的呼叫改回 `darkstar_normalize_compute_capability`。這是程式回滾，不動資料表。
2. 若已套用 rank 或 normalize 的 SQL 草案，使用對應 down 草案還原函式定義。PR #500 內的 down 草案是：
   - `modules/compute-pool-reliability/sql/002_darkstar_normalize_compute_capability_v2_draft_down.sql`
   - `modules/compute-pool-reliability/sql/001_darkstar_rank_compute_nodes_patch_draft_down.sql`
3. 回滾時不要 drop `compute_mesh_nodes`，也不要重建資料庫。
4. 不要新增 Edge Function 作為回滾手段。
5. 回滾後重新跑離線測試，確認 coordinator 仍呼叫 v1。
6. 任何正式回滾都須開創者明示核准。正式資料庫回滾：BLOCKED。

## 5. 誠實標註

| 項目 | 狀態 |
|---|---|
| `origin/main` 上兩個函式名稱的文字命中與行號 | CONFIRMED |
| 唯一儲存庫內執行期呼叫點是 coordinator `index.ts:37` 的 normalize | CONFIRMED |
| 前端 JS／HTML 呼叫點為 0 | CONFIRMED |
| `darkstar_rank_compute_nodes` 在儲存庫外是否被呼叫 | NOT VERIFIED |
| Stage 2 實際切換 | BLOCKED（需開創者核准） |
| 正式資料庫回滾 | BLOCKED（需開創者核准） |
