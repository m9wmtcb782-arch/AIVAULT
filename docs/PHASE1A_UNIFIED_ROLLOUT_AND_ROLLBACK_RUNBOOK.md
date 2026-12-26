# Phase 1A 統一上線與回退 Runbook（供開創者審閱）

- 任務：TASK-INTEG-E — Phase 1A 四合一整合驗證與開創者上線 Runbook
- 基地：第一基地 `m9wmtcb782-arch/AIVAULT`
- 分支：`feat/task-intege-phase1a-unified-verification`，直接自最新 `origin/main` `e3250374` 建立
- 性質：只新增檔案。本文件不是核准，也不會執行任何線上變更。每一階段都必須由開創者另行核准後才能進行。

## 1. 元件清單

| 元件 | Draft PR | Commit | 內容 |
|---|---|---|---|
| TASK-487-A | #495 | `51f0e443f4e66c67ded50877e3e591abd3b46a18` | Compute Mesh 准入控制、節點憑證、三態存活、租約、重放防護；私有 schema `aivault_compute_private` |
| TASK-GW-B | #497 | `38a1c7d4b7ca0ad333f4f773fe1b0e415d9beef0` | Gateway／Bridge 內部驗證 fail-closed、路由分級、內部呼叫端轉接、course-creator 防護草案 |
| TASK-POOL-C | #498 | `8188edd285d16e7d0e1fcbadf00fae8860f66ffb` | `darkstar_rank_compute_nodes_v2`、Bridge v38 憑證隔離、私有 schema `aivault_private` |
| TASK-NORM-D | #499 | `aaf0a4e13b3e1896501b4bc9c2e1a01f26d45290` | `darkstar_normalize_compute_capability_v2`、5 個瀏覽器 Coordinator 呼叫端的 User JWT 轉接 |
| TASK-INTEG-E | 本 PR | 見 PR | 整合、E2E 測試、統一 PG 演練、本 Runbook |

整合方式：四個 commit 的檔案以 cherry-pick 帶入，28 個檔案全部是新增，0 衝突。

## 2. 整合驗證結果

| 檢查 | 結果 | 狀態 |
|---|---|---|
| 檔案衝突 | 0 | CONFIRMED |
| 既有檔案修改 | 0 | CONFIRMED |
| `.github/workflows/`、`supabase/migrations/` 變更 | 0 | CONFIRMED |
| `node --test` 五套一起跑 | 91/91 通過（487-A 34、GW-B 26、POOL-C 14、NORM-D 10、INTEG-E 7） | CONFIRMED |
| E2E 外部網路請求 | 0 | CONFIRMED |
| `deno check` | 四個 PR 的 10 個 `.mjs`／`.ts` 模組與新 E2E 測試全部通過 | CONFIRMED |
| `pglast` | 8 份 SQL up／down 草案全部解析通過 | CONFIRMED |
| 統一 PG 17.12 演練 | 見第 3 節 | CONFIRMED（本機） |

## 3. 統一 PostgreSQL 17.12 演練（單一本機可丟棄資料庫）

基準資料：`compute_mesh_nodes` 18 筆（含 11 筆過期 READY 且 `memory_gb` 為 NULL 的節點）、`compute_mesh_tasks` 1 筆、`compute_mesh_assignments` 1 筆、`aivault_ai_agents` 3 筆，加上 `public_read_ai_agents` 政策與兩個原始 darkstar 函式。任務描述中的 `compute_mesh_task_assignments` 與 `ai_agents`，在 schema 快照中的實際名稱是 `compute_mesh_assignments` 與 `aivault_ai_agents`。

套用順序：#495 admission → #498 rank → #498 bridge → #499 normalizer。四份都成功，exit 0，沒有命名、schema、函式或資料表衝突。

| 項目 | 結果 |
|---|---|
| 私有表 | `aivault_compute_private` 5 張、`aivault_private` 3 張；RLS 全部啟用；policy 0 條 |
| anon／authenticated 權限 | 8 張私有表的 SELECT／INSERT／UPDATE／DELETE 全部為 false；兩個私有 schema 的 USAGE 為 false |
| 正規化 | 污染的 Android 8.1 WeChat 案例：原函式 `apple_silicon`；v2 `android`、`accelerators: []` |
| 排序 | 原函式 `min_memory_gb=1` 回傳 17 列，其中過期節點 11 列；v2 回傳 `FRESH-MEM-16`、`FRESH-MEM-2`、`FUTURE-2S`，過期節點 0 列 |
| 原函式 | 套用後定義雜湊不變：normalizer `58e9713e643bf1bfad41b47d91d32f02`、rank `71f0a0378d7ba148dbfd7974b557079c` |
| 基準資料 | 套用後筆數與資料雜湊不變 |

回退順序：#499 down → #498 Bridge down → #498 rank down → #495 admission down。四份都成功。

回退後：
- 四張基準表的筆數、資料雜湊、RLS 旗標、`public_read_ai_agents` 政策、兩個原函式的定義雜湊，都與套用前完全相同。
- 差異只有一項：`aivault_private` 與 `aivault_compute_private` 兩個私有 schema 及其 8 張表仍然保留。這是兩份 down 草案的設計：預設保留憑證與稽核證據，DROP 只以註解保留。
- Bridge down 會把 overlap 設定的 `legacy_read_enabled` 改為 true。
- 演練後已刪除暫存資料庫。

### 3.1 整合發現

`darkstar_rank_compute_nodes_v2` 內部仍呼叫原始的 `darkstar_normalize_compute_capability`（`modules/compute-pool-reliability/sql/001_darkstar_rank_compute_nodes_patch_draft.sql:53`），不是 v2。因此在統一資料庫中，v2 排序結果的 `platform_family` 仍出現 `apple_silicon`，其中包含被污染的 Android 節點所得到的標籤。排序的過期排除與記憶體門檻不受影響，但排序輸出的平台標籤與加速器欄位仍可能帶有舊污染。切換排序前，需要決定是否讓 rank v2 改用 normalizer v2。狀態：CONFIRMED（本機）；修正方式：REQUIRES TEST。

## 4. 分階段上線計畫

### Phase 1：非破壞性新增基礎
1. 在 staging 依序套用 #495 admission、#498 Bridge 私有表、#498 rank v2、#499 normalizer v2。
2. 確認原函式、既有呼叫端、資料筆數、RLS 與政策不變。
3. 此階段不切換任何呼叫端，對現有使用者沒有影響。
- 進入條件：開創者核准 staging 套用。
- 通過條件：私有表 RLS 啟用、anon／authenticated 無權限、原函式雜湊不變。

### Phase 2：影子觀察與呼叫端遷移
1. Bridge：建立私有憑證，設定有起訖時間的舊／新憑證重疊期間，記錄舊路徑使用情形。
2. Gateway：依 `modules/gateway-bridge-security/caller-migration-manifest.json` 遷移 19 個服務呼叫端；`academic-originality-image-ocr` 停止把 service-role 憑證當作內部標頭。
3. 5 個瀏覽器 Coordinator 呼叫端依 `modules/compute-mesh-client-migration/browser-caller-migration-manifest.json` 改用 User JWT 轉接。
4. 以 shadow 模式觀察 Gateway 路由分級的判斷，不阻擋請求。
- 通過條件：所有呼叫端在 staging 通過，影子期間沒有未預期的拒絕。
- 狀態：呼叫端清單是否完整涵蓋 repo 外的呼叫端：NOT VERIFIED。

### Phase 3：fail-closed 切換
1. Coordinator 改呼叫 normalizer v2；排序改用 rank v2，並先處理第 3.1 節的 normalizer 依賴。
2. Gateway 改為 enforce 模式，內部驗證 fail-closed，並執行 `ZERO_SPEND_POLICY_BLOCKED`。
3. 重疊期間結束後關閉 Bridge 舊憑證路徑。
4. 收回 anon／authenticated 對基礎代理表的公開讀取，前提是已提供去除敏感欄位的替代讀取方式。
- 狀態：BLOCKED，需開創者核准，且 Phase 1、2 通過。

## 5. 反向回退 Playbook

| 階段 | 回退順序 |
|---|---|
| Phase 3 | 先把 Gateway 從 enforce 改回 shadow 或前一版本；Bridge 重新開啟有期限的舊憑證路徑；Coordinator 改回呼叫原函式；Edge Function 回到前一個已部署版本 |
| Phase 2 | 還原已遷移的服務呼叫端與 5 個 HTML 到前一版；保留私有憑證資料 |
| Phase 1 | SQL 依反向順序執行：`modules/compute-pool-reliability/sql/002_darkstar_normalize_compute_capability_v2_draft_down.sql` → `modules/ai-bridge-isolation/sql/001_bridge_agent_credentials_draft_down.sql` → `modules/compute-pool-reliability/sql/001_darkstar_rank_compute_nodes_patch_draft_down.sql` → `modules/compute-mesh-admission/sql/001_admission_private_tables_draft_down.sql` |
| 程式碼 | 關閉 Draft PR，或 `git revert` 對應提交 |

私有 schema 的 DROP 只在開創者同意捨棄憑證與稽核證據、且沒有程式引用時才可執行。任何回退都不得刪除歷史節點、任務、指派或代理資料，也不得停用 RLS。

## 6. 狀態總表

| 項目 | 狀態 |
|---|---|
| 四個 PR 可無衝突整合，且全部是新增檔案 | CONFIRMED |
| 91 項離線測試通過 | CONFIRMED |
| 統一 PG 演練：套用無衝突、私有表權限正確、回退後基準資料與原函式不變 | CONFIRMED（本機） |
| rank v2 仍使用原 normalizer，平台標籤可能仍受污染 | CONFIRMED（本機） |
| 線上資料庫的函式、政策、授權與資料 | NOT VERIFIED |
| 已部署 Edge Function 是否驗證 User JWT 或內部憑證 | NOT VERIFIED |
| repo 外呼叫端 | NOT VERIFIED |
| 已部署 Edge Function 的前一版本是否可回退 | NOT VERIFIED |
| rank v2 改用 normalizer v2 的相容性 | REQUIRES TEST |
| 呼叫端遷移後的 staging 行為 | REQUIRES TEST |
| 任何線上套用、部署或切換 | BLOCKED（需開創者核准） |

## 7. 本 PR 新增檔案

- `tests/task-intege-phase1a-e2e-integration.test.mjs`
- `docs/PHASE1A_UNIFIED_ROLLOUT_AND_ROLLBACK_RUNBOOK.md`
