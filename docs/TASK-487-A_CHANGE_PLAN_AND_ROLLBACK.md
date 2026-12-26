# TASK-487-A 變更計畫與完整 Rollback 方案

- 任務：TASK-487-A — PR #487 Compute Mesh 安全與准入控制＋算力池節點可靠性
- 基地：第一基地 `m9wmtcb782-arch/AIVAULT`
- 分支：`feat/task-487a-compute-mesh-admission`（自 `origin/main` `14217eaf` 建立）
- 性質：純分支草案。未修改 `main`、未修改線上 Supabase `clcddygkaaqqtsbswgdf`、未部署 Edge Function、未修改 `.github/workflows/`、費用 $0。

## 1. 唯讀盤點結論（依據）

| 項目 | 狀態 | 依據 |
|---|---|---|
| PR #487 為文件型 Draft PR，定義節點憑證、雜湊保存、撤銷、指派租約、重放保護 | CONFIRMED | `gh pr view 487`；`docs/PHASE1A_COMPUTE_MESH_GATEWAY_AUTH_CONTRACT.md` §3、§4、§24、§54–§56 |
| PR #488 保存線上 Coordinator v64 原始碼；相對 `main` 只多 `cpu-u32-mix` 驗證與 `worker_hardware.runtime` | CONFIRMED | `git diff origin/main origin/reconcile/deployed-edge-source-20261226 -- supabase/functions/aivault-compute-coordinator` |
| Coordinator v64 以 body `nodeId`/`node_id` 決定註冊、心跳、領任務、進度、結果的節點；`node.register` 以 `upsert(onConflict: node_id)` 覆寫既有節點 | CONFIRMED | PR #488 `supabase/functions/aivault-compute-coordinator/index.ts` `registerNode`、`heartbeat`、`requestTask` |
| `requestTask` 沒有心跳 TTL 檢查；DB `READY` 節點可領任務 | CONFIRMED | 同上 `requestTask`；PR #487 §56.2 |
| `compute_mesh_nodes` 無憑證、擁有者、撤銷欄位；`compute_mesh_assignments` 無租約欄位 | CONFIRMED | `supabase/schema/public-schema-20261014.json`；PR #487 §24 |
| 能力正規化函式會讀入前一次輸出，造成裝置分類污染 | CONFIRMED（文件層級） | PR #487 修正計畫缺陷 A；本次未重新讀取線上函式定義 |
| 線上 11 個節點皆 `READY` 但心跳皆過期 | NOT VERIFIED（本次未連線上 DB，沿用 PR #487 2026-12-26 唯讀紀錄） | PR #487 errata |

## 2. 本次變更（全部新增，未修改任何既有檔案）

| 檔案 | 內容 |
|---|---|
| `modules/compute-mesh-admission/admission-core.mjs` | 准入核心 |
| `modules/compute-mesh-admission/admission-service.mjs` | 記憶體參考服務 |
| `modules/compute-mesh-admission/draft/coordinator-admission-gate-draft.ts` | 影子模式 Coordinator 閘門草案（未接線） |
| `modules/compute-mesh-admission/sql/001_admission_private_tables_draft.sql` | 新增私有表草案（未套用） |
| `modules/compute-mesh-admission/sql/001_admission_private_tables_draft_down.sql` | 回退草案 |
| `modules/compute-mesh-admission/README.md` | 模組說明 |
| `tests/task-487a-compute-mesh-admission.test.mjs` | 離線測試 |
| `docs/TASK-487-A_CHANGE_PLAN_AND_ROLLBACK.md` | 本文件 |

刻意**不**修改：`supabase/functions/aivault-compute-coordinator/*`、`supabase/functions/aivault-compute-mesh/*`、`darkstar_normalize_compute_capability`、`darkstar_rank_compute_nodes`、任何前端頁面、暗星／曙光／天衡／協作池相關檔案、`.github/workflows/`。原因：PR #487 §6、§8 要求先完成呼叫端盤點與遷移，未完成前不得強制新閘門；五個瀏覽器呼叫端目前不帶節點憑證，直接強制會中斷既有流程。

### 2.1 裝置辨識污染
- 節點身分由憑證雜湊對應的 `node_id` 決定。
- body 中 `nodeId`、`node_id`、`id`、`node.id`、`node.node_id` 與憑證節點不同 → 403 `DEVICE_IDENTITY_POLLUTION`。
- body `device_fingerprint` 與註冊綁定不同 → 409 `DEVICE_IDENTITY_POLLUTION`。
- 註冊時 `node_id` 已綁其他裝置、或裝置已綁其他 `node_id` → 409 `DEVICE_IDENTITY_POLLUTION`。
- 前端匿名 `node.register` → 403 `ENROLLMENT_APPROVAL_REQUIRED`，不建立也不覆寫節點。
- 平台分類只讀原始 `platform` / `user_agent` / `os`，不讀 `capability.aivault_compute_capability`；判斷順序 iPhone/iOS → Android → macOS → Linux → Windows → unknown。

### 2.2 過期節點與可靠性
- 三態：`ONLINE_VERIFIED`、`STALE_EXPIRED`、`UNVERIFIABLE`（定義見模組 README）。
- 在線只看伺服器記錄的「已驗證心跳」`last_authenticated_heartbeat_at`；DB `READY`、`available=true`、未驗證 `last_seen` 都不算。
- 排程先做硬性資格過濾，再排序；沒有合格節點時回 `no_capacity: true`，不降低條件。
- 不刪除任何節點、任務、指派；撤銷、租約過期只改狀態。

### 2.3 身分驗證、撤銷、租約、重放
- SHA-256 雜湊＋逐字元固定時間比較（`timingSafeEqualHex`），無硬編碼密鑰。
- 撤銷或過期憑證：心跳、領任務、進度、結果一律拒絕；輪替會撤銷舊版本並保留裝置綁定。
- 租約：`lease_id`、`lease_generation`、`lease_expires_at`；同一任務、同一節點同時只能有一個 ACTIVE 租約；舊 generation 被 fencing 拒絕；過期租約標記 `EXPIRED` 後可重新發放且 generation 遞增；已驗證結果重複提交為冪等，不同結果不得覆寫。
- 重放：`x-aivault-node-timestamp` 須在 ±5 分鐘內，否則 401 `TIMESTAMP_OUT_OF_WINDOW`；`x-aivault-node-nonce` 每個節點只能用一次，重複回 409 `REPLAY_DETECTED`。

### 2.4 能力證據
- 證據須為 `capability-evidence-v1`、`node_id` 相符、來源為 `server_challenge_probe` 或 `runtime_benchmark`、探測摘要為 64 位十六進位且在伺服器已知集合內、時間未過期且非未來、RAM 與 runtime 有可信來源。
- 客戶端心跳送來的能力資料一律標記 `client_reported`，不能通過驗證，也不能覆蓋伺服器記錄的證據。
- 高規格工作（`high_spec`、`requires_gpu`、`min_vram_gb`、llm/audio/video）另需已驗證 GPU 證據與 VRAM。

## 3. 未來上線步驟（全部需要開創者另行核准，本次未執行）

1. Gate A：確認 PR #488 來源對帳完成。
2. Gate B：完成 Coordinator 呼叫端盤點；確認擁有者核准身分來源（目前 NOT VERIFIED）。
3. Gate C：在可丟棄／staging DB 套用 `001_admission_private_tables_draft.sql` 並驗證回退。
4. 由擁有者核准流程為節點發行憑證（只保存雜湊）。
5. Gate D：將閘門以 **shadow** 模式接入 Coordinator，只記錄 `would_allow`，不阻擋。
6. 遷移五個瀏覽器呼叫端與四個服務呼叫端。
7. Gate E：開創者核准後才切換 `enforce`。

## 4. 上線前唯讀檢查（未來執行時）

- 確認 `aivault_compute_private` 尚不存在或內容已知。
- 記錄 `compute_mesh_nodes`、`compute_mesh_tasks`、`compute_mesh_assignments` 筆數作為基準。
- 確認三張表 RLS 仍為啟用。
- 確認沒有重複 `node_id`。

## 5. Rollback

### 5.1 程式碼
- 本分支只新增檔案，且未接入任何執行路徑。回退方式：關閉或不合入 Draft PR，或 `git revert <commit>`。不需要重新部署任何 Edge Function，因為沒有部署。
- 若未來已以 shadow 模式接入 Coordinator：先把模式維持／改回 shadow 或移除閘門呼叫，再重新部署前一版 Coordinator 原始碼（來源：PR #488 對帳版本）。

### 5.2 SQL
- 回退腳本：`modules/compute-mesh-admission/sql/001_admission_private_tables_draft_down.sql`。
- 先回退程式碼並停止發行憑證，再執行回退腳本。
- 腳本只把 ACTIVE 憑證改為 `REVOKED`、ACTIVE 租約改為 `REVOKED`，不刪除任何資料，保留稽核證據（PR #487 §24）。
- 只有在開創者明確同意捨棄准入稽核證據、且沒有程式引用時，才可執行腳本中註解掉的 `DROP`，且只針對本次新增的私有物件。
- 既有 `compute_mesh_*` 三張表在 up 與 down 中都沒有被修改。

### 5.3 本機驗證紀錄

見第 6 節。

## 6. 驗證結果

- `node --test tests/task-487a-compute-mesh-admission.test.mjs`：34/34 通過。涵蓋正向路徑、過期節點、裝置辨識污染、重放與撤銷、偽造能力、DB `READY` 防誤判、零刪除、影子模式閘門。
- `deno check` 三個模組檔（含草案 `.ts`）：通過。
- `pglast` 解析 up（18 敘述）與 down（4 敘述）：通過。
- 本機 PostgreSQL 17.12 可丟棄資料庫 `task487a_dryrun`：建立模擬舊表（11 節點、1 任務、44 指派）→ up → 寫入測試綁定／憑證／租約 → down。結果：舊表筆數維持 11／1／44；憑證與租約改為 `REVOKED` 且仍保留；三張舊表 RLS 仍啟用。另驗證：同裝置綁第二個節點、同節點第二個 ACTIVE 憑證、非雜湊格式憑證、重複 nonce、同任務或同節點第二個 ACTIVE 租約皆被約束拒絕；新表 RLS 全啟用、0 條 policy、anon／authenticated 無授權。
- 約束驗證另外確認 up 可重複執行（`IF NOT EXISTS`）。
- 既有 `tests/compute-pool-coordinator.test.mjs`、`tests/tensor-pipeline.test.mjs`、`tests/compute-multiple-devices.test.mjs` 在 `origin/main` 上即無法載入：測試只移除 `import ...;` 結尾的行，但 `main` 的 Coordinator／Mesh 原始碼第一行是 `import "../_shared/neural-bus.ts"; // neural bus ...`，殘留 import 造成 `SyntaxError`。本分支未修改這些檔案，屬既有問題，未在本任務修正。

## 7. 未驗證項目

- 線上 Supabase `clcddygkaaqqtsbswgdf` 目前結構、節點狀態、RLS 與授權：NOT VERIFIED（本次未連線）。
- 正式環境密鑰與 Gateway 設定：NOT VERIFIED。
- 真實 GPU 節點、實體硬體、VRAM、推論能力：NOT VERIFIED。
- 擁有者／操作者核准身分來源：NOT VERIFIED（PR #487 §3.1）。
- 節點端安全保存憑證的方式：NOT VERIFIED。
- 所有 Coordinator 呼叫端是否能遷移到節點憑證：NOT VERIFIED。
- 草案閘門與 Coordinator v64 的實際整合行為：REQUIRES TEST（尚未接線）。
- 重放 nonce 在多個 Edge isolate 之間的一致性：REQUIRES TEST（需資料庫唯一鍵，草案 SQL 已含 `(node_id, nonce)` 主鍵，但未接入）。
- 正式部署：BLOCKED，需開創者核准與 Gate A–E。
