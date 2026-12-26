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

TASK-FIX-F 重新演練的基準資料：`compute_mesh_nodes` 19 筆（含 11 筆過期 READY 且 `memory_gb` 為 NULL 的節點，以及 1 筆心跳新鮮、記憶體 8 GB、但巢狀舊輸出被污染為 `apple_silicon`／`metal_mlx` 的 Android 8.1 WeChat 節點 `FRESH-ANDROID-WECHAT-POLLUTED`）（含 11 筆過期 READY 且 `memory_gb` 為 NULL 的節點）、`compute_mesh_tasks` 1 筆、`compute_mesh_assignments` 1 筆、`aivault_ai_agents` 3 筆，加上 `public_read_ai_agents` 政策與兩個原始 darkstar 函式。任務描述中的 `compute_mesh_task_assignments` 與 `ai_agents`，在 schema 快照中的實際名稱是 `compute_mesh_assignments` 與 `aivault_ai_agents`。

套用順序（TASK-FIX-F 起）：#495 admission → #499 normalizer v2 → #498 rank v2 → #498 Bridge。rank v2 現在依賴 normalizer v2，所以 normalizer v2 必須先套用。四份都成功，exit 0，沒有命名、schema、函式或資料表衝突。

| 項目 | 結果 |
|---|---|
| 私有表 | `aivault_compute_private` 5 張、`aivault_private` 3 張；RLS 全部啟用；policy 0 條 |
| anon／authenticated 權限 | 8 張私有表的 SELECT／INSERT／UPDATE／DELETE 全部為 false；兩個私有 schema 的 USAGE 為 false |
| 正規化 | 污染的 Android 8.1 WeChat 案例：原函式 `apple_silicon`；v2 `android`、`accelerators: []` |
| 排序 | rank v2 排除全部 11 個過期節點；空條件下回傳 `FRESH-ANDROID-WECHAT-POLLUTED`、`FRESH-MEM-16`、`FRESH-MEM-2`、`FRESH-MEM-NULL`、`FUTURE-2S` |
| 排序標籤 | `FRESH-ANDROID-WECHAT-POLLUTED` → `android`、`[]`；`FRESH-MEM-16`（真正的 macOS Apple Silicon，有 Apple M2 與 Metal 原始證據）→ `apple_silicon`、`metal_mlx`；其餘新鮮節點 → `linux`、`[]`。除真正的 Apple Silicon 節點外，`apple_silicon` 或 `metal_mlx` 殘留數為 0 |
| 原函式 | 套用後定義雜湊不變：normalizer `58e9713e643bf1bfad41b47d91d32f02`、rank `71f0a0378d7ba148dbfd7974b557079c` |
| 基準資料 | 套用後筆數與資料雜湊不變 |

回退順序（TASK-FIX-F 起）：#498 Bridge down → #498 rank v2 down → #499 normalizer v2 down → #495 admission down。四份都成功，沒有相依性錯誤。

回退後：
- 四張基準表的筆數、資料雜湊、RLS 旗標、`public_read_ai_agents` 政策、兩個原函式的定義雜湊，都與套用前完全相同。
- 差異只有一項：`aivault_private` 與 `aivault_compute_private` 兩個私有 schema 及其 8 張表仍然保留。這是兩份 down 草案的設計：預設保留憑證與稽核證據，DROP 只以註解保留。
- Bridge down 會把 overlap 設定的 `legacy_read_enabled` 改為 true。
- 演練後已刪除暫存資料庫。

### 3.1 整合發現與修正（TASK-FIX-F）

- 先前發現：`darkstar_rank_compute_nodes_v2` 呼叫原始 normalizer，排序輸出的平台標籤可能帶有舊污染。
- 修正：`modules/compute-pool-reliability/sql/001_darkstar_rank_compute_nodes_patch_draft.sql:53` 改為呼叫 `public.darkstar_normalize_compute_capability_v2(...)`，參數與回傳鍵（`platform_family`、`accelerators`、`ai_role`）與原函式相容。
- 驗證：本機 PostgreSQL 17.12 中，新鮮但被污染的 Android 8.1 WeChat 節點在 rank v2 結果中為 `android`、`[]`，沒有 `apple_silicon` 或 `metal_mlx` 殘留。狀態：CONFIRMED（本機）。
- 相依性：rank v2 依賴 normalizer v2，因此回退時必須先移除 rank v2，再移除 normalizer v2。

### 3.2 dark-star-compute 入口驗證

- `dark-star-compute` 原始碼不在 `origin/main`，只在 PR #488 分支 `supabase/functions/dark-star-compute/index.ts`。
- PR #487 `docs/PHASE1A_COMPUTE_MESH_GATEWAY_AUTH_CONTRACT.md` 第 775-790 行（第 29 節）記錄：部署版本 v32、`verify_jwt=false`，入口沒有使用者 JWT 驗證，也沒有入口內部憑證驗證；任務狀態讀取沒有檢查擁有者。
- 新增草案 `modules/compute-mesh-admission/dark-star-compute-auth-guard.mjs`：
  - 使用者 JWT：檢查格式、`alg` 不是 none、由伺服器提供的簽章驗證函式、`exp`、拒絕 `anon`。沒有提供簽章驗證函式時拒絕。
  - 節點憑證：SHA-256 常數時間比對、撤銷與到期檢查、時間窗與 nonce 重放防護。
  - 匿名請求與 `x-aivault-compute-worker`、`x-aivault-internal`、`x-darkstar-key` 等靜態標記一律拒絕。
- 草案未接入 `dark-star-compute`。PR #488 鏡像是否等於目前部署的 v32：NOT VERIFIED。

## 4. 分階段上線計畫

### Phase 1：非破壞性新增基礎
1. 在 staging 依序套用 #495 admission、#499 normalizer v2、#498 rank v2、#498 Bridge 私有表。
2. 確認原函式、既有呼叫端、資料筆數、RLS 與政策不變。
3. 此階段不切換任何呼叫端，對現有使用者沒有影響。
- 進入條件：開創者核准 staging 套用。
- 通過條件：私有表 RLS 啟用、anon／authenticated 無權限、原函式雜湊不變。

### Phase 2：影子觀察與呼叫端遷移
1. Bridge：建立私有憑證，設定有起訖時間的舊／新憑證重疊期間，記錄舊路徑使用情形。
2. Gateway：依 `modules/gateway-bridge-security/caller-migration-manifest.json` 遷移 19 個服務呼叫端；`academic-originality-image-ocr` 停止把 service-role 憑證當作內部標頭。
3. 5 個瀏覽器 Coordinator 呼叫端依 `modules/compute-mesh-client-migration/browser-caller-migration-manifest.json` 改用 User JWT 轉接。
4. 以 shadow 模式觀察 Gateway 路由分級的判斷，不阻擋請求。
5. `dark-star-compute`：盤點所有呼叫端（頁面、Edge Function、排程、worker），並以 shadow 方式記錄入口驗證草案會拒絕哪些請求，不實際阻擋。呼叫端清單：NOT VERIFIED。
- 通過條件：所有呼叫端在 staging 通過，影子期間沒有未預期的拒絕。
- 狀態：呼叫端清單是否完整涵蓋 repo 外的呼叫端：NOT VERIFIED。

### Phase 3：fail-closed 切換
1. Coordinator 改呼叫 normalizer v2；排序改用 rank v2（已改為呼叫 normalizer v2）。
5. `dark-star-compute` 入口改為 fail-closed：使用者動作要求有效使用者 JWT，伺服器對伺服器呼叫使用專用服務身分，任務讀取限制為建立者或 reviewer。需先完成呼叫端遷移與負向測試。狀態：REQUIRES TEST。
2. Gateway 改為 enforce 模式，內部驗證 fail-closed，並執行 `ZERO_SPEND_POLICY_BLOCKED`。
3. 重疊期間結束後關閉 Bridge 舊憑證路徑。
4. 收回 anon／authenticated 對基礎代理表的公開讀取，前提是已提供去除敏感欄位的替代讀取方式。
- 狀態：BLOCKED，需開創者核准，且 Phase 1、2 通過。

### Phase 2 呼叫端盤點：dark-star-compute 與 aivault-ai-bridge（TASK-DSC-G）

清單檔：`modules/compute-mesh-client-migration/dark-star-compute-and-bridge-caller-manifest.json`。搜尋範圍是 `origin/main` 與 PR #488 部署原始碼鏡像，已排除本分支新增的 Phase 1A 草案文件與測試。

| 目標 | 來源 | 檔案 | 行號 | 類型 | 目前標頭 | 風險 | 遷移動作 |
|---|---|---|---|---|---|---|---|
| aivault-ai-bridge | origin/main | `supabase/functions/technical-dark-star/index.ts` | 6、126、127 | edge_function | Content-Type；有設定內部密鑰時加 `x-aivault-internal` 與 `Authorization: Bearer <內部密鑰>`；body 帶 `agent_key` | HIGH | 改用綁定 technical-dark-star 的專用服務憑證，不再以 body `agent_key` 作為身分 |

- `dark-star-compute`：`origin/main` 與 PR #488 鏡像中都沒有找到呼叫其端點的程式。`origin/main` 的 `technical-dark-star/index.ts:125` 只是任務類型字串 `dark-star-compute`，不是呼叫。
- PR #488 鏡像沒有額外的呼叫端。鏡像中的 `dark-star-compute/index.ts` 與 `aivault-ai-bridge/index.ts` 是目標服務本身。
- 文件、changelog、inventory 中的提及列在 manifest 的 references 清單，不計為呼叫端。
- repo 外的呼叫端（repo 外的頁面、私有協作頁、排程、外部客戶端）：NOT VERIFIED。

## 5. 反向回退 Playbook

| 階段 | 回退順序 |
|---|---|
| Phase 3 | 先把 Gateway 從 enforce 改回 shadow 或前一版本；Bridge 重新開啟有期限的舊憑證路徑；Coordinator 改回呼叫原函式；Edge Function 回到前一個已部署版本 |
| Phase 2 | 還原已遷移的服務呼叫端與 5 個 HTML 到前一版；保留私有憑證資料 |
| Phase 1 | SQL 依反向順序執行：`modules/ai-bridge-isolation/sql/001_bridge_agent_credentials_draft_down.sql` → `modules/compute-pool-reliability/sql/001_darkstar_rank_compute_nodes_patch_draft_down.sql` → `modules/compute-pool-reliability/sql/002_darkstar_normalize_compute_capability_v2_draft_down.sql` → `modules/compute-mesh-admission/sql/001_admission_private_tables_draft_down.sql` |
| 程式碼 | 關閉 Draft PR，或 `git revert` 對應提交 |

私有 schema 的 DROP 只在開創者同意捨棄憑證與稽核證據、且沒有程式引用時才可執行。任何回退都不得刪除歷史節點、任務、指派或代理資料，也不得停用 RLS。

## 6. 狀態總表

| 項目 | 狀態 |
|---|---|
| 四個 PR 可無衝突整合，且全部是新增檔案 | CONFIRMED |
| 91 項離線測試通過 | CONFIRMED |
| 統一 PG 演練：套用無衝突、私有表權限正確、回退後基準資料與原函式不變 | CONFIRMED（本機） |
| rank v2 已改用 normalizer v2，污染的 Android 節點在排序結果中為 android 且無 metal_mlx | CONFIRMED（本機） |
| dark-star-compute 入口驗證草案離線測試 | CONFIRMED（離線） |
| PR #488 的 dark-star-compute 鏡像是否等於部署 v32 | NOT VERIFIED |
| dark-star-compute 與 aivault-ai-bridge 的 repo 內呼叫端盤點 | CONFIRMED（origin/main：ai-bridge 呼叫端 1 個，dark-star-compute 呼叫端 0 個；PR #488 鏡像無額外呼叫端） |
| dark-star-compute 與 aivault-ai-bridge 的 repo 外／外部呼叫端 | NOT VERIFIED |
| 線上資料庫的函式、政策、授權與資料 | NOT VERIFIED |
| 已部署 Edge Function 是否驗證 User JWT 或內部憑證 | NOT VERIFIED |
| repo 外呼叫端 | NOT VERIFIED |
| 已部署 Edge Function 的前一版本是否可回退 | NOT VERIFIED |
| rank v2 輸出欄位與現有呼叫端的相容性 | REQUIRES TEST |
| dark-star-compute 接入驗證草案後的 staging 行為 | REQUIRES TEST |
| 呼叫端遷移後的 staging 行為 | REQUIRES TEST |
| 任何線上套用、部署或切換 | BLOCKED（需開創者核准） |

## 7. 本 PR 新增檔案

- `tests/task-intege-phase1a-e2e-integration.test.mjs`
- `docs/PHASE1A_UNIFIED_ROLLOUT_AND_ROLLBACK_RUNBOOK.md`

TASK-FIX-F 另新增：
- `modules/compute-mesh-admission/dark-star-compute-auth-guard.mjs`
- `tests/task-fixf-dark-star-compute-auth-guard.test.mjs`

TASK-DSC-G 另新增：
- `modules/compute-mesh-client-migration/dark-star-compute-and-bridge-caller-manifest.json`
- `tests/task-dscg-caller-manifest.test.mjs`
