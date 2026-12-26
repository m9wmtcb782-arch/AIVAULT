# TASK-487-A — Compute Mesh 准入控制（Admission Control）草案

分支：`feat/task-487a-compute-mesh-admission`（自 `origin/main` 建立）
狀態：**Draft，未接線、未部署、未套用任何 SQL**。

## 檔案

| 檔案 | 用途 |
|---|---|
| `admission-core.mjs` | 純函式核心：憑證雜湊比對、裝置身分綁定、三態分類、能力證據驗證、平台分類、租約與重放規則 |
| `admission-service.mjs` | 記憶體參考實作（離線測試用），示範註冊、心跳、領任務、進度、結果、撤銷、輪替 |
| `draft/coordinator-admission-gate-draft.ts` | Deno 影子模式閘門草案，**未**接入 `supabase/functions/aivault-compute-coordinator` |
| `sql/001_admission_private_tables_draft.sql` | 新增私有 schema 草案（未套用） |
| `sql/001_admission_private_tables_draft_down.sql` | 回退草案（只改狀態，不刪資料） |
| `../../tests/task-487a-compute-mesh-admission.test.mjs` | 離線測試矩陣 |
| `../../docs/TASK-487-A_CHANGE_PLAN_AND_ROLLBACK.md` | 變更計畫與完整 Rollback |

## 對齊 PR #487 契約

- 節點憑證走 `Authorization: Bearer <node-credential>`（§3.2）；伺服器只保存 SHA-256 雜湊。
- 節點身分一律由憑證紀錄推導；body 內 `nodeId` / `node_id` / `node.id` 只作一致性檢查，不一致回 403 `DEVICE_IDENTITY_POLLUTION`。
- 裝置指紋與 `node_id` 在核准註冊時一次性綁定，之後不可改綁或被其他裝置重用（409 `DEVICE_IDENTITY_POLLUTION`）。
- 每個指派都有伺服器產生的 `lease_id`、`lease_generation`、`lease_expires_at`（§3.3）。
- 新增資料放在 `aivault_compute_private`，不修改 `compute_mesh_nodes` / `compute_mesh_tasks` / `compute_mesh_assignments`（§24）。

## 本草案新增、PR #487 未指定名稱的欄位

- 重放保護標頭：`x-aivault-node-timestamp`、`x-aivault-node-nonce`（契約只要求 replay protection，未指定傳輸格式）。
- 能力證據格式 `capability-evidence-v1`（契約要求證據與來源標記，未指定 JSON 結構）。

## 三態

- `ONLINE_VERIFIED`：有效憑證、未撤銷、已核准綁定、已驗證能力證據、且伺服器記錄的「已驗證心跳」在 TTL（預設 120 秒）內。
- `STALE_EXPIRED`：身分與證據可驗證，但心跳缺失、格式錯誤、來自未來或超過 TTL，或仍有已過期未回收的租約。
- `UNVERIFIABLE`：缺憑證、憑證無效／撤銷／過期、節點未核准，或能力證據缺失／自報／過期／不符。

資料庫 `status = 'READY'` 與未驗證的 `last_seen` 永遠不作為在線證據。

## 執行測試

```bash
node --test tests/task-487a-compute-mesh-admission.test.mjs
deno check modules/compute-mesh-admission/draft/coordinator-admission-gate-draft.ts
```
