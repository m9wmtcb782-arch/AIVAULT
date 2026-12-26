# Phase 1A Stage 2 差異預覽

本文件只預覽，不修改 `supabase/functions/aivault-compute-coordinator/index.ts`，也不部署、不改正式資料庫。

## 1. 精準 Unified Diff 預覽

基準是 `origin/main` `a758e40e4c7c274bc44b5675860ee3b4f6c0f869` 的 coordinator。目前第 36 到 43 行是：

```ts
async function recognize(node: Record<string, unknown>) {
  const { data, error } = await db.rpc("darkstar_normalize_compute_capability", {
    p_platform: node.platform ?? null,
    p_gpu: node.gpu && typeof node.gpu === "object" ? node.gpu : {},
    p_capability: node.capability ?? {},
    p_accelerator: node.accelerator ?? {},
    p_memory_gb: node.memory_gb ?? null,
  });
```

建議的最小 patch 如下。預設仍走 v1。不新增 Edge Function。

```diff
--- a/supabase/functions/aivault-compute-coordinator/index.ts
+++ b/supabase/functions/aivault-compute-coordinator/index.ts
@@ -33,8 +33,14 @@
   return null;
 }
 
+function capabilityRpcName(version = Deno.env.get("COMPUTE_CAPABILITY_RPC_VERSION")) {
+  return String(version ?? "").trim().toLowerCase() === "v2"
+    ? "darkstar_normalize_compute_capability_v2"
+    : "darkstar_normalize_compute_capability";
+}
+
 async function recognize(node: Record<string, unknown>) {
-  const { data, error } = await db.rpc("darkstar_normalize_compute_capability", {
+  const { data, error } = await db.rpc(capabilityRpcName(), {
     p_platform: node.platform ?? null,
     p_gpu: node.gpu && typeof node.gpu === "object" ? node.gpu : {},
     p_capability: node.capability ?? {},
     p_accelerator: node.accelerator ?? {},
     p_memory_gb: node.memory_gb ?? null,
   });
```

選擇規則：`v2` 才呼叫 `darkstar_normalize_compute_capability_v2`。未設定、空值或無效值都回到 `darkstar_normalize_compute_capability`。此規則由 `tests/phase1a-stage2-shadow-diff.test.mjs` 單元測試。

## 2. 影子對照摘要表

以下結果來自本機 PostgreSQL 17.12，載入 `origin/main` 的 v1 SQL 與 PR #500 的 v2 草案後實際查詢。

| 樣本 | v1 | v2 |
|---|---|---|
| Android 8.1 WeChat WebView，且 capability 內有先前輸出的 apple_silicon / metal_mlx | `platform_family=apple_silicon`，`accelerators=["metal_mlx"]` | `platform_family=android`，`accelerators=[]`，`runtime_environment=wechat_webview` |
| Apple Silicon Mac | `apple_silicon`，`["metal_mlx"]` | `apple_silicon`，`["metal_mlx"]`，維持可用 |
| `gpu.webgpu = false` | 仍標成 `accelerators=["webgpu"]` | `accelerators=[]`，不再把否定旗標當成有 WebGPU |
| 過期仍為 READY 的節點 | `darkstar_rank_compute_nodes` 仍列入 STALE | `darkstar_rank_compute_nodes_v2` 排除 STALE |
| 健康桌面（Windows + NVIDIA CUDA） | `accelerators=["cuda_tensor"]`，`ai_role=gpu_ai_accelerator`，有列入排名 | 同樣保留 `cuda_tensor` 與 `gpu_ai_accelerator`，有列入排名。`platform_family` 由 v1 的 `nvidia` 變成 v2 的 `windows` |

健康桌面的加速器與角色沒有退化，但平台家族標籤不完全相同。這一點如實記錄，不寫成完全相同。

## 3. 開創者核准後執行步驟

以下全部 BLOCKED，直到開創者明示核准。此任務沒有執行這些步驟。

1. 在非正式資料庫並存部署 v2：先套用 `modules/compute-pool-reliability/sql/002_darkstar_normalize_compute_capability_v2_draft.sql`，再套用 `modules/compute-pool-reliability/sql/001_darkstar_rank_compute_nodes_patch_draft.sql`。不要取代 v1 函式。
2. 在開創者核准後，才把上面的最小 patch 套到既有 `aivault-compute-coordinator`。不要新增 Edge Function。
3. 部署後先維持 `COMPUTE_CAPABILITY_RPC_VERSION=v1` 或不要設定，確認仍呼叫 v1。
4. 再開創者核准後，設定 `COMPUTE_CAPABILITY_RPC_VERSION=v2`。
5. 煙霧檢查：Android WeChat 不再被標成 apple_silicon；Apple Silicon Mac 仍是 apple_silicon / metal_mlx；`webgpu: false` 不再得到 webgpu；過期 READY 不進入 rank v2。

## 4. 10 秒快速回滾

若已設定環境變數，切回 v1：

```bash
supabase secrets set COMPUTE_CAPABILITY_RPC_VERSION=v1
```

這個切換不需要重新部署、不需要資料庫 migration、不需要新增 Edge Function。前提是上面的選擇器 patch 已經部署，而且 v1 函式仍在。

若選擇器本身有問題，再用 git 把 coordinator 還原到仍寫死 v1 的版本。不要刪除資料表，不要重建資料庫。

## 5. 誠實標註

| 項目 | 狀態 |
|---|---|
| 五個樣本的本機 v1 / v2 對照 | CONFIRMED（本機 PostgreSQL 17.12） |
| 選擇器預設回 v1 | CONFIRMED（單元測試） |
| coordinator 原始碼本波未被修改 | CONFIRMED |
| 正式環境 secret 切換與煙霧檢查 | REQUIRES TEST |
| 套用 patch、部署 v2、切換 v2 | BLOCKED（需開創者核准） |
