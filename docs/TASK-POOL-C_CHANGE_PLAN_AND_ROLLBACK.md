# TASK-POOL-C 變更計畫與完整 Rollback 方案

- 任務：TASK-POOL-C — `darkstar_rank_compute_nodes` 過期節點排除＋AI Bridge v38 憑證隔離
- 基地：第一基地 `m9wmtcb782-arch/AIVAULT`
- 分支：`feat/task-poolc-rank-and-bridge-isolation`（直接自 `origin/main` `14217eaf` 建立，不從 PR #495／#497 分支）
- 性質：純新增草案。未修改任何既有檔案、未在 `supabase/migrations/` 放置檔案、未修改 `.github/workflows/`、未動線上 Supabase、未部署、未合併 `main`、費用 $0。

## 1. 唯讀盤點結果

### 1.1 `darkstar_rank_compute_nodes`（origin/main）

定義位置：`supabase/migrations/20261007_darkstar_compute_capability_v1.sql:67-128`。

| 項目 | 內容 | 狀態 |
|---|---|---|
| 參數 | `p_task_profile jsonb default '{}'::jsonb` | CONFIRMED |
| 回傳欄位 | `node_id, score, platform_family, accelerators, memory_gb, ai_role, reasons` | CONFIRMED |
| 候選條件 | `coalesce(available,false)=true` 且 `status in ('READY','AVAILABLE','IDLE','ONLINE')`（約 88-90 行） | CONFIRMED |
| 計分 | 記憶體符合 +40、偏好加速器符合 +30（無偏好 +10）、任務類型符合 +20／+15、`last_seen` 在 2 分鐘內 +10（約 92-113 行） | CONFIRMED |
| 為何回傳 11 個過期 READY 節點 | 心跳新鮮度只影響 +10 加分，不是候選條件；記憶體只影響分數與 `reasons.memory_ok`，不過濾 | CONFIRMED（本機重現） |
| 權限 | `revoke ... from public, anon`；`grant ... to authenticated`（129-130 行） | CONFIRMED |
| 線上函式是否與 repo 定義一致、是否有正式呼叫端 | NOT VERIFIED | 本次未連線上 DB |

PR #487 `docs/PHASE1A_CREDENTIAL_ISOLATION_ROLLOUT.md:415`（§23）與 `docs/PHASE1A_COMPUTE_MESH_GATEWAY_AUTH_CONTRACT.md:1816-1855`（§56）的要求：心跳新鮮度須為硬性條件、未來或格式錯誤時間戳視為過期、記憶體 NULL 不得滿足正數門檻、先過濾資格再排序、保留歷史資料。

### 1.2 AI Bridge

| 發現 | 狀態 | 位置 |
|---|---|---|
| `aivault-ai-bridge` 原始碼不在 `origin/main`，只在 PR #488 分支 | CONFIRMED | `git ls-tree` |
| `serviceAgent()` 在內部密鑰通過後採用 body `agent_key`（預設 technical-dark-star） | CONFIRMED | PR #488 `supabase/functions/aivault-ai-bridge/index.ts:13` |
| `owner()` 在沒有 owner code 時退回 Join Code | CONFIRMED | 同檔 `:11` |
| 註冊接受呼叫端提供的 `permissions` | CONFIRMED | 同檔 `:24` |
| `compute/status` 回傳任務與指派，未檢查任務是否屬於該代理 | CONFIRMED | 同檔 `:19`、`:28` |
| `public.aivault_ai_agents` 有 `public_read_ai_agents` SELECT 政策，對象 anon、authenticated | CONFIRMED（schema 快照） | `supabase/schema/public-schema-20261014.json` |
| 線上政策與授權目前狀態 | NOT VERIFIED | 本次未連線上 DB |

### 1.3 PR #487 憑證隔離計畫

- 檔案：PR #487 `docs/PHASE1A_CREDENTIAL_ISOLATION_ROLLOUT.md`。
- §2：建議 `aivault_private.agent_credentials`，欄位 `agent_id, token_hash, credential_version, created_at, rotated_at, revoked_at, last_used_at`；撤銷 PUBLIC／anon／authenticated 存取；維持 SHA-256 相容。
- §3 Phase B：私有查詢優先，公開欄位備援須有時限並留下稽核。
- §6：回退不得刪除舊雜湊或私有表，保留證據。
- §7：必要測試矩陣（本次逐項對應，見第 5 節）。
- §16：v38 各路由目標；內部服務須綁定固定服務身分；`compute/request` 須有 `compute_request` 權限；`compute/status` 須檢查擁有者或 reviewer。

## 2. 本次新增檔案

| 檔案 | 內容 |
|---|---|
| `modules/compute-pool-reliability/sql/001_darkstar_rank_compute_nodes_patch_draft.sql` | 新增 `darkstar_compute_node_is_fresh_v2` 與 `darkstar_rank_compute_nodes_v2`；不取代原函式 |
| `modules/compute-pool-reliability/sql/001_darkstar_rank_compute_nodes_patch_draft_down.sql` | 只移除上述兩個新函式 |
| `modules/ai-bridge-isolation/bridge-v38-isolation.mjs` | Bridge v38 憑證隔離離線參考模組 |
| `modules/ai-bridge-isolation/sql/001_bridge_agent_credentials_draft.sql` | `aivault_private` 私有憑證、服務身分、重疊期間設定表 |
| `modules/ai-bridge-isolation/sql/001_bridge_agent_credentials_draft_down.sql` | 保留資料的回退 |
| `tests/task-poolc-rank-and-bridge-isolation.test.mjs` | 離線測試 |
| `docs/TASK-POOL-C_CHANGE_PLAN_AND_ROLLBACK.md` | 本文件 |

### 2.1 排序函式設計說明

- 任務要求提供修補後的排序函式。為了維持「只新增檔案、既有消費者行為不變」，修補以**新函式** `darkstar_rank_compute_nodes_v2(jsonb)` 提供，簽章與回傳欄位和原函式完全相同。原函式 `darkstar_rank_compute_nodes` 不被修改。
- 未來切換時，可在呼叫端改呼叫 v2，或在開創者核准後以 v2 定義 `CREATE OR REPLACE` 原函式。後者屬於修改既有行為，本次未做。
- v2 硬性條件（在計分之前）：
  1. 心跳新鮮：`last_seen` 為 NULL、超過 TTL（預設 120 秒）、或超前現在超過 clock skew（預設 5 秒）→ 排除。`timestamptz` 欄位本身不會有格式錯誤字串。
  2. 記憶體：`min_memory_gb > 0` 時，儲存的 `memory_gb` 必須非 NULL 且 ≥ 門檻。只採用資料表欄位，不採用正規化函式從 JSON 推測的記憶體。
  3. 加速器：`required_accelerator` 指定，或 `require_accelerator=true` 且有 `preferred_accelerator` 時，宣告的加速器必須包含該項。
  4. `gpu_required=true` 時，宣告的加速器須包含 webgpu／cuda_tensor／metal_mlx。
- 加速器仍是「宣告值」，不是已驗證的硬體證據；硬體證據驗證屬 TASK-487-A 範圍。宣告值的可信度：NOT VERIFIED。

### 2.2 Bridge v38 模組

- 先查私有 SHA-256 憑證；只有在明確啟用且在起訖時間內的重疊期間，才會查舊公開欄位雜湊，並記錄 `legacy_credential_fallback` 稽核事件。沒有結束時間的重疊期間視為無效。
- 常數時間比較；撤銷的憑證回 401，不會退回其他代理身分。
- 內部服務憑證綁定單一代理；body `agent_key` 不符 → 403 `AGENT_KEY_SPOOF_FORBIDDEN`。代理 token 帶不符的 `agent_key` 也同樣拒絕。
- 註冊使用伺服器核准的最小權限範本；要求 owner／reviewer 權限位元或角色 → 403 `PRIVILEGE_ESCALATION_FORBIDDEN`。
- `compute/request`：沒有 `compute_request` 權限 → 403 `COMPUTE_PERMISSION_DENIED`，不建立任務。
- `compute/status`：非任務發起代理且非已核准 reviewer → 403 `CROSS_AGENT_ACCESS_FORBIDDEN`，不洩漏任務內容。
- 代理列表只回傳核准欄位，不含 permissions、endpoint_url、token hash。

## 3. 分階段上線（全部需開創者另行核准）

1. 在可丟棄或 staging DB 套用兩份 up 草案並驗證回退。
2. 排序：讓呼叫端在 staging 改用 v2，比對新舊結果與無可用節點時的行為。
3. Bridge Phase B：建立私有表，交易內回填雜湊並比對筆數（不輸出雜湊）。
4. 部署 Bridge v38 候選版，先讀私有表。
5. 重疊期間：設定 `overlap_starts_at`／`overlap_ends_at`，期間內舊 token 仍可用；每次舊路徑驗證都留下稽核。期間結束後關閉舊路徑。
6. Phase C：切換到去除敏感欄位的代理列表，再收回 anon／authenticated 對基礎表的 SELECT。
7. Phase D：分批輪替 token，確認後撤銷舊 token。

## 4. Rollback

### 4.1 排序函式
- 執行 `modules/compute-pool-reliability/sql/001_darkstar_rank_compute_nodes_patch_draft_down.sql`：只 DROP 兩個新函式。原函式從未被修改。
- 若未來已用 v2 定義取代原函式，回退時須以 `supabase/migrations/20261007_darkstar_compute_capability_v1.sql:67-128` 的原始定義 `CREATE OR REPLACE` 回去，並恢復原授權。
- 不觸碰任何節點、任務、指派資料。

### 4.2 Bridge
- 先把 Bridge 程式回退到 v37。
- 執行 `modules/ai-bridge-isolation/sql/001_bridge_agent_credentials_draft_down.sql`：只把重疊設定標為允許舊路徑，不刪除任何資料。
- 只有在開創者同意捨棄憑證證據、且沒有程式引用時，才可執行腳本中註解掉的 DROP，且只針對本次新增物件。
- `public.aivault_ai_agents` 的資料、政策、授權都未被修改。

### 4.3 程式碼
- 本分支只新增檔案且未接入任何執行路徑。回退：關閉 Draft PR 或 `git revert <commit>`。

## 5. PR #487 §7 測試矩陣對應

| §7 測試 | 本次結果 |
|---|---|
| Existing active agent token | CONFIRMED（離線，私有表） |
| New registration with approved role template | CONFIRMED（只在私有儲存雜湊） |
| Registration requesting owner/reviewer bits | CONFIRMED（403） |
| Invalid/revoked token | CONFIRMED（401） |
| Internal service token + mismatched agent_key | CONFIRMED（403） |
| Agent A requests Agent B task status | CONFIRMED（403，無洩漏） |
| Agent without compute permission requests task | CONFIRMED（403，未建立任務） |
| Agent roster read | CONFIRMED（只回核准欄位） |
| anon/authenticated read base agent table | NOT VERIFIED（Phase C 尚未執行；本次未改基礎表） |
| anon/authenticated read private schema/table | CONFIRMED（本機 PG：permission denied） |
| Owner roster | REQUIRES TEST（owner 授權來源未驗證） |
| Existing messages/ack/heartbeat | REQUIRES TEST（heartbeat 已測；messages／ack 未在草案模組實作） |
| Rollback to previous Bridge | REQUIRES TEST（SQL 回退已在本機驗證保留資料；Bridge 版本回退未部署測試） |

## 6. 驗證結果

- `node --test tests/task-poolc-rank-and-bridge-isolation.test.mjs`：14/14 通過；fetch spy 外部請求 0。
- `deno check modules/ai-bridge-isolation/bridge-v38-isolation.mjs`：通過。
- `pglast`：4 份 SQL 草案皆解析通過。
- 本機 PostgreSQL 17.12，可丟棄資料庫：
  - 排序：舊函式在 `min_memory_gb=1` 時回傳 17 列，其中 11 列是過期 READY 且 `memory_gb` NULL 的節點。套用草案後，v2 回傳 3 列，過期節點 0 列；超前 10 分鐘的節點被排除，超前 2 秒（在 5 秒容許內）的節點保留；`memory_gb` NULL 的新鮮節點在正數門檻下被排除；`min_memory_gb=8` 只回 16 GB 與 32 GB 節點；`required_accelerator=cuda_tensor` 與 `gpu_required=true` 只回有宣告 CUDA 的節點。
  - 排序回退：down 後只剩原有兩個 darkstar 函式，原函式定義雜湊不變；節點 18、任務 1、指派 1 筆不變；三張 compute_mesh 表 RLS 仍啟用。
  - Bridge：3 張私有表 RLS 全部啟用、0 條 policy；anon／authenticated 對 schema 無 USAGE，對表無 SELECT／INSERT／UPDATE／DELETE；anon 實際查詢得到 permission denied。down 後代理 3 筆、私有憑證 3 筆都保留。
  - 測試後已刪除可丟棄資料庫。

## 7. 狀態總表

| 項目 | 狀態 |
|---|---|
| 原排序函式回傳過期 READY 節點（本機重現） | CONFIRMED |
| v2 排除過期、未來、NULL 記憶體節點（本機） | CONFIRMED |
| 私有憑證表 RLS 與權限（本機） | CONFIRMED |
| 線上函式定義、節點資料、Bridge 政策與授權 | NOT VERIFIED |
| 排序函式的正式呼叫端 | NOT VERIFIED |
| 宣告加速器是否代表真實硬體 | NOT VERIFIED |
| owner 授權來源 | NOT VERIFIED |
| v2 與現有呼叫端相容性 | REQUIRES TEST |
| Bridge v38 與 technical-dark-star、receiver、協作頁相容性 | REQUIRES TEST |
| 正式套用 SQL 或部署 | BLOCKED（需開創者核准） |
