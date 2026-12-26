# TASK-NORM-D 變更計畫與完整 Rollback 方案

- 任務：TASK-NORM-D — 能力正規化 v2（切斷自我污染）＋ 5 個瀏覽器 Coordinator 呼叫端的 User JWT 轉接草案
- 基地：第一基地 `m9wmtcb782-arch/AIVAULT`
- 分支：`feat/task-normd-capability-normalizer-and-client-adapter`，直接自最新 `origin/main` `e3250374` 建立
- 性質：純新增草案。未修改任何既有檔案，包含 5 個 HTML。未在 `supabase/migrations/` 放置檔案。未覆寫 `darkstar_normalize_compute_capability`。未動線上 Supabase、未部署、未合併 `main`、費用 $0。

## 1. 唯讀盤點

### 1.1 原正規化函式（origin/main）

位置：`supabase/migrations/20261007_darkstar_compute_capability_v1.sql:12-62`。

| 項目 | 內容 | 狀態 |
|---|---|---|
| 參數 | `p_platform text`, `p_gpu jsonb`, `p_capability jsonb`, `p_accelerator jsonb`, `p_memory_gb numeric`，皆有預設值 | CONFIRMED |
| 回傳 | jsonb：`platform_family`, `accelerators`, `memory_gb`, `ai_role`, `recognition_version` | CONFIRMED |
| 搜尋字串 | 第 24-29 行把 `p_platform`、整個 `p_gpu`、整個 `p_capability`、整個 `p_accelerator` 串成一個字串 | CONFIRMED |
| 污染迴圈 | 第 27 行包含整個 `p_capability::text`，因此巢狀的 `aivault_compute_capability` 舊輸出也會被當成證據 | CONFIRMED |
| 平台判斷 | 第 35 行：只要出現 `mac`、`macos`、`apple silicon` 或 `apple` 就判為 `apple_silicon`。Android／WeChat 的 UA 含 `AppleWebKit`，也會命中 `apple` | CONFIRMED |
| 加速器 | 第 44 行：出現 `metal`、`mlx`、`apple silicon` 或 `macos` 就加入 `metal_mlx`，舊輸出裡的標籤會被保留 | CONFIRMED |
| 呼叫端 | repo 內 Coordinator `supabase/functions/aivault-compute-coordinator/index.ts:37` 呼叫此 RPC | CONFIRMED（repo 原始碼） |
| 線上定義與線上資料 | 本次未連線上 DB | NOT VERIFIED |

PR #487 `docs/PHASE1A_COMPUTE_CAPABILITY_SCHEDULER_FIX_PLAN_20261226.md` 第 12-28 行（缺陷 A）描述同一問題，並要求只用明確選取的原始欄位、不把舊輸出當證據。第 54-63 行是正規化測試案例。

本機重現：Android 8.1 WeChat WebView UA 加上巢狀舊輸出 `platform_family: apple_silicon`、`accelerators: [metal_mlx]`，原函式回傳 `apple_silicon` 與 `["metal_mlx"]`。

### 1.2 五個瀏覽器 Coordinator 呼叫端（origin/main）

五個檔案都呼叫 `POST .../functions/v1/aivault-compute-coordinator`，都沒有送 `Authorization`。

| 檔案 | 端點行 | 送出位置 | 動作 | 目前標頭 |
|---|---|---|---|---|
| `aivault-compute-nn-dispatch.html` | 50 | 76 `liveCreate`、80 `liveEvidence` | `task.create`、`mesh.evidence` | 只有 content-type |
| `aivault-compute-nn-node.html` | 35 | 59 `api`；動作在 127、129、138、140、144 | `node.register`、`task.request`、`task.progress`、`task.result`、`task.failure` | content-type ＋ `x-aivault-compute-worker: nn-infer-v1` |
| `compute-mesh-gpu-test.html` | 673 | 963 `coordinatorRequest`（標頭 970-973）；呼叫在 1267、1313、1448、1695、1776、1824、2718、3066、3147 | `node.register`、`node.heartbeat`、`task.request`、`task.progress`、`task.result`、`task.create` | 只有 Content-Type |
| `compute-mesh-worker-test.html` | 322 | 462 `coordinatorRequest`（標頭 470-473）；呼叫在 525、590、675、781、835 | `node.register`、`node.heartbeat`、`task.request`、`task.progress`、`task.result` | 只有 Content-Type |
| `compute-mesh-gpu-worker-v2-test.html` | 第 1 行，字元位移 4730 | `api` 字元位移 5743；動作位移 6996、7680、8648 | `node.register`、`node.heartbeat`、`task.request` | content-type、accept ＋ `x-aivault-compute-worker: webgpu-v2` |

- 這五個檔案目前沒有登入或 JWT 取得流程：CONFIRMED（原始碼搜尋未見 Authorization／session）。
- 已部署 Coordinator 是否要求或驗證 User JWT：NOT VERIFIED。
- `compute-mesh-gpu-test.html` 含暗星介面。本次未修改。

## 2. 新增檔案

| 檔案 | 內容 |
|---|---|
| `modules/compute-pool-reliability/sql/002_darkstar_normalize_compute_capability_v2_draft.sql` | 新增 `darkstar_compute_strip_prior_output_v2` 與 `darkstar_normalize_compute_capability_v2` |
| `modules/compute-pool-reliability/sql/002_darkstar_normalize_compute_capability_v2_draft_down.sql` | 只移除上述兩個新函式 |
| `modules/compute-mesh-client-migration/coordinator-jwt-adapter.mjs` | 前端 User JWT 轉接模組 |
| `modules/compute-mesh-client-migration/browser-caller-migration-manifest.json` | 5 個 HTML 的呼叫位置、轉接介面、驗證步驟 |
| `tests/task-normd-capability-normalizer-and-client-adapter.test.mjs` | 離線測試 |
| `docs/TASK-NORM-D_CHANGE_PLAN_AND_ROLLBACK.md` | 本文件 |

### 2.1 v2 正規化規則

- 先從 `p_gpu`、`p_capability`、`p_accelerator` 移除舊輸出鍵：`aivault_compute_capability`、`platform_family`、`accelerators`、`ai_role`、`recognition_version`、`runtime_environment`、`provenance`、`normalizer_version`。
- 平台判斷順序：android → apple_mobile（iPhone／iPad／iPod／iOS）→ apple_silicon → windows → linux → unknown。
- `apple_silicon` 需要 macOS 原始證據，加上 Apple Silicon 原始證據（Apple M 系列、apple silicon、arm64、aarch64）。只有 `AppleWebKit`、`mac` 或 `apple` 不算。
- Intel Mac 沒有 Apple Silicon 證據時回 `unknown`，不會是 `apple_silicon`。
- `metal_mlx` 只在原始欄位出現 metal／mlx，且平台是 `apple_silicon` 或 `unknown` 時加入。android、apple_mobile、windows、linux 不會得到 `metal_mlx`。
- 回傳保留原有五個鍵，另加 `runtime_environment` 與 `provenance`。
- 權限：撤銷 PUBLIC／anon 執行權，授予 authenticated，與原函式相同。

已知限制：iPad 使用桌面版 UA（內容是 Macintosh，沒有 iPad 字樣）時，若 iPad 字樣只在其他欄位，v2 會回 `unknown`。它不會被判成 `apple_silicon`，但也不會是 `apple_mobile`。REQUIRES TEST。

### 2.2 JWT 轉接模組

- `coordinatorRequestWithUserJwt(payload, { getAccessToken, extraHeaders })`。
- JWT 缺少、格式錯誤、`alg=none`、已過期、或不是 `role=authenticated` 且有 `sub` 的使用者 token：在本機回 `LOGIN_REQUIRED`，網路請求 0 次。
- 移除 `x-aivault-internal`、`x-darkstar-key`、`x-aivault-compute-worker`、其他 `x-aivault-*`／`x-darkstar-*`、`apikey`，以及呼叫端自帶的 `authorization`。
- 通過檢查後才加上 `Authorization: Bearer <user jwt>`。
- 用戶端只檢查格式與到期時間，簽章驗證仍須由伺服器負責。

## 3. 分階段切換（每階段都需開創者核准）

1. 在可丟棄或 staging DB 套用 v2 草案，重跑本文件第 5 節案例。
2. Coordinator 在 staging 改呼叫 v2，比對新舊輸出，確認呼叫端能接受新增欄位。
3. 確認已部署 Coordinator 的 JWT 驗證方式，再讓 5 個 HTML 依 manifest 改用轉接模組。先在測試頁驗證未登入時不送出請求。
4. 正式切換後保留原函式一段時間，以便回退。

## 4. Rollback

### 4.1 SQL
- 執行 `modules/compute-pool-reliability/sql/002_darkstar_normalize_compute_capability_v2_draft_down.sql`。
- 只 DROP 兩個 v2 函式。原函式與所有資料表資料不動。
- 若 Coordinator 已改呼叫 v2，先把 Coordinator 改回呼叫原函式，再移除 v2。

### 4.2 用戶端
- 本次沒有修改任何 HTML，因此沒有用戶端需要回退。
- 未來若 HTML 已改用轉接模組，回退方式是還原該 HTML 的前一版，或 revert 該次提交。

### 4.3 本分支
- 本分支只新增檔案，且未接入任何執行路徑。回退：關閉 Draft PR，或 `git revert <commit>`。

## 5. 驗證結果

- `node --test tests/task-normd-capability-normalizer-and-client-adapter.test.mjs`：10/10 通過；外部網路請求 0 次。
- `deno check modules/compute-mesh-client-migration/coordinator-jwt-adapter.mjs`：通過。
- `pglast`：up 5 個陳述式、down 2 個陳述式，皆解析通過。
- 本機 PostgreSQL 17.12，可丟棄資料庫 `tasknormd`，測試後已刪除：
  - Android 8.1 WeChat WebView 污染案例：原函式 → `apple_silicon`、`["metal_mlx"]`；v2 → `android`、`[]`，`runtime_environment` 為 `wechat_webview`。
  - iPhone、iPad → `apple_mobile`。
  - macOS ＋ Apple M2 ＋ Metal → `apple_silicon`、`["metal_mlx"]`。
  - Intel Mac、帶污染舊輸出的 Intel Mac → `unknown`、`[]`。
  - Linux ＋ CUDA → `linux`、`["cuda_tensor"]`；Linux 帶污染舊輸出 → `linux`、`[]`。
  - Windows → `windows`；Windows ＋ CUDA → `windows`、`["cuda_tensor"]`。
  - 空字串、NULL、無意義字串、只有污染舊輸出、頂層舊輸出 → `unknown`、`[]`。
  - Android `; wv)` → `android`，`runtime_environment` 為 `android_webview`。
  - 重複正規化：把 v2 輸出放回 `p_capability`，或以巢狀 `aivault_compute_capability` 放回，結果與第一次相同。拿掉 `p_platform` 後再餵回 v2 輸出，結果是 `unknown`、`[]`，沒有沿用舊標籤。
  - down 之後只剩原函式與 `darkstar_rank_compute_nodes`。原函式定義雜湊前後都是 `58e9713e643bf1bfad41b47d91d32f02`。節點 11、任務 1、指派 1 筆不變，節點表 RLS 仍啟用。
  - v2 執行權：anon 無，authenticated 有。

## 6. 狀態總表

| 項目 | 狀態 |
|---|---|
| 原函式會把巢狀舊輸出當成證據，並把 Android WeChat 判成 apple_silicon | CONFIRMED（本機重現） |
| v2 在本機案例中切斷污染並正確分類 | CONFIRMED |
| down 只移除 v2，原函式與資料不變 | CONFIRMED |
| 五個 HTML 呼叫端目前不送 Authorization | CONFIRMED（原始碼） |
| 轉接模組在 JWT 無效時不送出請求，並移除靜態標記標頭 | CONFIRMED（離線測試） |
| 線上函式定義、線上節點資料 | NOT VERIFIED |
| 已部署 Coordinator 是否驗證 User JWT | NOT VERIFIED |
| 所有正式消費者是否能接受 v2 新增欄位 | NOT VERIFIED |
| iPad 桌面版 UA 的分類 | REQUIRES TEST |
| 五個 HTML 實際接入轉接模組後的瀏覽器行為 | REQUIRES TEST |
| 正式套用 SQL 或修改 HTML | BLOCKED（需開創者核准） |
