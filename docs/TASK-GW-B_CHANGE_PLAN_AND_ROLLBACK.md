# TASK-GW-B 變更計畫與完整 Rollback 方案

- 任務：TASK-GW-B — AI Gateway／AI Bridge 安全與 PR #488／#493
- 基地：第一基地 `m9wmtcb782-arch/AIVAULT`
- 分支：`feat/task-gwb-gateway-bridge-security`（直接自 `origin/main` `14217eaf` 建立）
- 性質：純新增草案。未修改任何既有檔案、未修改 `.github/workflows/`、未動線上 Supabase、未部署、未合併 `main`、費用 $0。

## 1. 唯讀盤點結果

### 1.1 AI Gateway 雙密鑰缺失 fail-open

| 發現 | 狀態 | 位置 |
|---|---|---|
| `checkInternalAuth` 在 `AI_GATEWAY_INTERNAL_SECRET` 與 `GATEWAY_INTERNAL_SECRET` 都沒有時 `return true` | CONFIRMED | PR #488 `supabase/functions/ai-gateway/index.ts:465-477`；`origin/main` 同檔 `407-421`（`418` 行 `if (!configuredSecret) return true`） |
| 密鑰比對使用一般字串相等 `===`，非常數時間 | CONFIRMED | PR #488 同檔（`internalHeader === configuredSecret`） |
| POST 在 `checkInternalAuth` 失敗時回 401 `UNAUTHORIZED` | CONFIRMED | PR #488 同檔 POST 分支（約 `6888` 行） |
| GET 在驗證前回應，揭露 capabilities、provider_pool、defaults | CONFIRMED | PR #488 同檔 `6747` 起的 GET 分支 |
| 正式環境是否設定內部密鑰 | NOT VERIFIED | 本次未讀取任何 secret |

### 1.2 ZERO_SPEND

| 發現 | 狀態 | 位置 |
|---|---|---|
| 部署版 Gateway 以 `zeroCostProviderAllowed` 過濾，全部不允許時回 403 `ZERO_SPEND_POLICY_BLOCKED`；allowlist 缺失即拒絕 | CONFIRMED | PR #488 `supabase/functions/ai-gateway/index.ts:60-65, 4311, 4928` |
| `origin/main` 的 Gateway 沒有 `ZERO_SPEND_POLICY_BLOCKED` 字串，使用 `PAID_DENIED` 付費拒絕 | CONFIRMED | `origin/main` 同檔 `4239, 4824` |
| 正式環境 `AIVAULT_ZERO_COST_PROVIDER_ALLOWLIST` 內容 | NOT VERIFIED | 未讀取 |

### 1.3 academic-originality-image-ocr 誤用 service role

| 發現 | 狀態 | 位置 |
|---|---|---|
| 第 18 行讀取 `SUPABASE_SERVICE_ROLE_KEY` 存入 `key`，第 9 行把它放進 `x-aivault-internal` 呼叫 ai-gateway | CONFIRMED | PR #488 `supabase/functions/academic-originality-image-ocr/index.ts:9, 18` |
| 該函式本身先以使用者 token 呼叫 `auth.getUser` | CONFIRMED | 同檔 `19-21` |

### 1.4 AI Bridge v37

| 發現 | 狀態 | 位置 |
|---|---|---|
| `internal()` 在密鑰缺失時回 false（fail-closed），但以 `===` 比較 | CONFIRMED | PR #488 `supabase/functions/aivault-ai-bridge/index.ts:10` |
| 內部密鑰通過時，可用 body `agent_key` 指定代理身分（預設 technical-dark-star） | CONFIRMED | 同檔 `13` |
| 呼叫 Coordinator 時只在有密鑰時附內部標頭 | CONFIRMED | 同檔 `15` |

### 1.5 Compute Coordinator v64

| 發現 | 狀態 | 位置 |
|---|---|---|
| 分派前沒有呼叫者驗證；以 body nodeId 決定節點 | CONFIRMED | PR #488 `supabase/functions/aivault-compute-coordinator/index.ts` `Deno.serve` 分派段 |
| live-voice v2 送靜態標記 `x-aivault-internal: dark-star-sandbox` | CONFIRMED | PR #488 `supabase/functions/technical-dark-star-live-voice-v2/index.ts:92` |

### 1.6 PR #493 course-creator

| 發現 | 狀態 | 位置 |
|---|---|---|
| PR #493 只新增 `docs/COURSE_CREATOR_AUTH_REMEDIATION_TEST_PLAN.md`（127 行） | CONFIRMED | `gh pr view 493` |
| `course-creator`／`course-creator-ai` 原始碼不在 `origin/main` 或 PR #488 | CONFIRMED | `git ls-tree` 與全 repo grep 0 筆 |
| PR #493 描述：wrapper v36 不驗證使用者 JWT；下游 v35 在驗證與 provider 之前回 `ZERO_SPEND_POLICY_BLOCKED` | NOT VERIFIED（僅文件描述，無法對照原始碼） | PR #493 文件 §1–§2 |
| course-creator 呼叫端 | NOT VERIFIED | repo 內 0 筆字面引用；私有頁與外部用戶端未盤點 |

## 2. 呼叫端盤點（字面搜尋 `functions/v1/<name>`）

完整清單（含行號、憑證型態、遷移方式）在 `modules/gateway-bridge-security/caller-migration-manifest.json`。

- AI Gateway 服務呼叫端：PR #488 新增的 Edge Function 加上 `origin/main` 既有 Edge Function，共 19 筆（含 `.github/scripts/city_mem_admin.py`）。其中 service-role 直接或作為備援送出的有：`academic-originality-image-ocr`、`aivault-agent-evolution`、`cognitive-engine`、`dark-star-ebook-ingest`（3 檔）。完全不帶憑證的有 `aivault-causality`。
- AI Gateway 瀏覽器呼叫端：`origin/main` 30 處引用（多為 anon key 或使用者 session）。瀏覽器不得取得內部密鑰，需另建使用者 JWT 路徑。
- AI Bridge 呼叫端：只找到 `supabase/functions/technical-dark-star/index.ts:6`。
- Coordinator 服務呼叫端：`dark-star-compute`、`aivault-ai-bridge`、`technical-dark-star-live-voice-v2`、`technical-dark-star`。PR #487 列的 `cognitive-engine` 直接呼叫 Coordinator，本次字面搜尋未找到：NOT VERIFIED。
- Coordinator 5 個瀏覽器呼叫端：`aivault-compute-nn-dispatch.html:50`、`aivault-compute-nn-node.html:35`、`compute-mesh-gpu-test.html:674`、`compute-mesh-worker-test.html:323`、`compute-mesh-gpu-worker-v2-test.html:1`。只有 content-type，或靜態標記 `x-aivault-compute-worker`。
- repo 以外的外部呼叫端：NOT VERIFIED。動態組合 URL 的呼叫端：NOT VERIFIED。

## 3. 本次新增檔案

| 檔案 | 內容 |
|---|---|
| `modules/gateway-bridge-security/internal-auth.mjs` | fail-closed 內部憑證驗證：雙密鑰缺失回 503 `INTERNAL_AUTH_MISCONFIGURED`；SHA-256 後常數時間比較；拒絕 service-role JWT／`sb_secret_`（403 `SERVICE_ROLE_AS_INTERNAL_FORBIDDEN`）；拒絕靜態標記（403 `STATIC_MARKER_SPOOF_REJECTED`）；HMAC 簽章信封（時間窗＋nonce 防重放） |
| `modules/gateway-bridge-security/route-tier-gatekeeper.mjs` | 路由分級 `PUBLIC_HEALTH`／`USER_JWT_REQUIRED`／`INTERNAL_SERVICE_ONLY`／`HYBRID_USER_OR_INTERNAL`；預設 shadow 模式；最小化健康回應；zero-spend 判斷 |
| `modules/gateway-bridge-security/internal-caller-adapter.mjs` | 服務呼叫端替代介面，永不轉送 service-role key；沒有專用憑證時拒絕呼叫 |
| `modules/gateway-bridge-security/caller-migration-manifest.json` | 呼叫端遷移清單 |
| `modules/gateway-bridge-security/draft/course-creator-guard-draft.mjs` | course-creator wrapper 安全閘門草案與下游 zero-spend 參考模型 |
| `tests/task-gwb-gateway-bridge-security.test.mjs` | 離線測試 |
| `docs/TASK-GW-B_CHANGE_PLAN_AND_ROLLBACK.md` | 本文件 |

## 4. 分階段上線順序（全部需開創者另行核准）

1. **Shadow／觀察**：以 shadow 模式接入，只記錄 `would_allow`／`would_status`，不阻擋任何請求。
2. **呼叫端遷移**：服務呼叫端改用專用內部憑證或簽章信封；`academic-originality-image-ocr` 停止把 service-role key 放進 `x-aivault-internal`；瀏覽器呼叫端改走使用者 JWT 路徑；5 個 Coordinator 瀏覽器頁改走伺服器中介或節點憑證（TASK-487-A）。
3. **設定專用密鑰**：由開創者在核准的 secret 管理流程設定；本次未建立、未讀取任何 secret。
4. **Enforce fail-closed**：確認 shadow 紀錄中沒有合法呼叫端會被拒後，才切換 enforce。
5. course-creator：先完成呼叫端盤點與產品授權決策（PR #493 §6），再於 staging 套用 wrapper 閘門；下游 `ZERO_SPEND_POLICY_BLOCKED` 提前返回必須保留。

## 5. 呼叫端遷移檢查清單

- [ ] `academic-originality-image-ocr`：改用 `callGatewayInternal`
- [ ] service-role 送往 Gateway 的呼叫端：`aivault-agent-evolution`、`cognitive-engine`、`dark-star-ebook-ingest`
- [ ] 無憑證或轉送呼叫端憑證的 Gateway 呼叫端：見 manifest
- [ ] 30 處瀏覽器 Gateway 引用：使用者 JWT 路徑與匿名聊天政策（NOT VERIFIED）
- [ ] Bridge → Coordinator：設定並驗證獨立服務身分
- [ ] live-voice v2 靜態標記改為真正的服務憑證
- [ ] 5 個 Coordinator 瀏覽器呼叫端
- [ ] course-creator／course-creator-ai 呼叫端盤點（目前 NOT VERIFIED）

## 6. Rollback

### 6.1 程式碼
- 本分支只新增檔案，且未接入任何執行路徑。回退：關閉 Draft PR 或 `git revert <commit>`。不需重新部署。
- 若未來已接入：先把模式改回 shadow，再重新部署接入前的 Edge Function 原始碼（Gateway／Bridge／Coordinator 以 PR #488 對帳版本為準）。

### 6.2 Edge Function
- 本次未部署。未來若部署後需回退，重新部署上一個已對帳版本，並確認 `verify_jwt` 設定與回退前一致。

### 6.3 Secret 輪替
- 本次未建立或輪替任何 secret。
- 未來若 enforce 後需回退：先回退程式碼，再決定是否輪替專用內部密鑰；不得把 service-role key 重新當作內部標頭。輪替須由開創者核准。
- service-role key 曾出現在 `x-aivault-internal`，是否需要輪替由開創者決定：REQUIRES TEST／需審查。

### 6.4 資料
- 本次沒有 SQL，沒有資料庫寫入，沒有刪除任何紀錄。

## 7. 驗證結果

- `node --test tests/task-gwb-gateway-bridge-security.test.mjs`：26/26 通過。
- `deno check`：4 個模組檔通過。
- 測試期間以 fetch spy 取代 `globalThis.fetch`，外部請求數 0。
- 沒有 SQL，因此未執行 pglast 或本機 PG。

## 8. 狀態總表

| 項目 | 狀態 |
|---|---|
| Gateway 雙密鑰缺失 fail-open（原始碼層級） | CONFIRMED |
| OCR 以 service-role key 作為 `x-aivault-internal` | CONFIRMED |
| 部署版 Gateway zero-spend 守衛存在 | CONFIRMED |
| 新模組離線測試 | CONFIRMED |
| 正式環境內部密鑰是否設定 | NOT VERIFIED |
| 線上 Edge Function 部署版本與設定 | NOT VERIFIED |
| repo 外呼叫端、私有頁呼叫端 | NOT VERIFIED |
| course-creator 原始碼與呼叫端 | NOT VERIFIED |
| cognitive-engine 是否直接呼叫 Coordinator | NOT VERIFIED |
| 模組接入實際 Edge Function 後的行為 | REQUIRES TEST |
| staging 影子模式觀察 | REQUIRES TEST |
| 瀏覽器使用者 JWT 路徑與匿名聊天政策 | REQUIRES TEST |
| 正式 enforce 與部署 | BLOCKED（需開創者核准與呼叫端遷移完成） |
