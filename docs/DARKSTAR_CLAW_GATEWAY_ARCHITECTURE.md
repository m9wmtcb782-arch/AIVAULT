# 暗星 Claw Gateway 架構說明

- 任務：TASK-DARKSTAR-CLAW-1（Route B：Dark Star Claw Gateway Module）
- 分支：`feat/darkstar-claw-gateway`，直接自最新 `origin/main` 建立
- 性質：純新增模組。純 Node.js ESM，零第三方依賴，零 `node_modules`。不部署、不連線上 Supabase、費用 $0。

## 1. 架構

| 元件 | 檔案 | 說明 |
|---|---|---|
| 設定與工具閘門 | `modules/darkstar-claw-gateway/config.mjs` | `openclaw.json` 風格設定。預設主代理 `darkstar`。`tools.exec.mode` 預設 `ask`。沙盒必須啟用。 |
| 控制平面 | `modules/darkstar-claw-gateway/gateway.mjs` | 預設只綁 loopback。非 loopback 且沒有 token 時拒絕啟動，代碼 `NON_LOOPBACK_TOKEN_REQUIRED`。Session 依代理、通道、傳送者隔離。子代理委派檢查 `subagents.allowAgents`。HTTP 伺服器只有在明確呼叫時才啟動。 |
| 本地記憶 | `modules/darkstar-claw-gateway/memory-store.mjs` | `MEMORY.md`、每日筆記、`sessions/<sessionId>.jsonl`。每個代理獨立目錄。阻擋路徑穿越。不依賴 Supabase。 |
| 技能載入 | `modules/darkstar-claw-gateway/skill-loader.mjs` | 只讀解析 `SKILL.md` 的 name、description、metadata。不執行腳本、shell 或 eval。未驗證的可執行區塊會被標記。 |
| 人格 | `modules/darkstar-claw-gateway/personas/darkstar/SOUL.md` | 暗星繁體中文人格，保留開創者權限邊界、誠實狀態標籤與 ZERO_SPEND_POLICY。 |
| 模型路由 | `modules/darkstar-claw-gateway/model-router.mjs` | 免費優先：ollama → compute-mesh → 免費 groq／gemini。 |
| 通道 | `modules/darkstar-claw-gateway/channel-router.mjs` | web-local、telegram、discord、line。預設空白名單即拒絕。密鑰只以名稱引用。 |

### 模型路由規則
1. ollama：本機離線。預設 `threads: 2`，適合 2019 Intel Mac。當 `freeMemoryRatio < 0.25` 或 `swapUsedMb > 500` 時跳過，原因 `LOCAL_RESOURCE_BACKOFF`。
2. compute-mesh：只有 `liveness === 'ONLINE_VERIFIED'` 的節點可用。過期或未驗證節點跳過。
3. groq／gemini：只有設定明確啟用、標記為免費層、且仍有免費額度時才使用。
4. 付費供應商或付費模型：`ZERO_SPEND_POLICY_BLOCKED`。
5. 所有免費路徑都不可用：`QUOTA_EXHAUSTED`，附上每個供應商的嘗試紀錄，不會改用付費模型。

## 2. 免費本機啟動

1. 確認 Node.js 可用。不需要安裝套件。
2. 模組不會自動監聽連接埠。
3. 預設主機是 `127.0.0.1`。若要綁定其他位址，必須提供非空的 `auth.token` 或 `authToken`。
4. 記憶目錄由呼叫端指定，建議放在本機暫存或專用資料夾。
5. 本模組尚未接入暗星現有頁面或 Edge Function。

## 3. 與既有系統的關係

本分支只新增 `modules/darkstar-claw-gateway/`、`tests/darkstar-claw-gateway.test.mjs` 與本文件。沒有修改暗星既有語音／影片、曙光、天衡、協作池或任何 HTML。狀態：CONFIRMED（git diff 只有新增檔案）。

## 4. 回退

1. 關閉 Draft PR，或 `git revert` 本分支提交。
2. 若只需移除模組，刪除 `modules/darkstar-claw-gateway/`、`tests/darkstar-claw-gateway.test.mjs` 與本文件。
3. 沒有資料庫變更，沒有 migration，沒有部署。

## 5. 狀態

| 項目 | 狀態 |
|---|---|
| 預設設定、loopback、exec ask、非 loopback 無 token 拒絕啟動 | CONFIRMED（離線測試） |
| 記憶隔離與路徑穿越阻擋 | CONFIRMED（離線測試） |
| SKILL.md 只讀解析、不執行 | CONFIRMED（離線測試） |
| 免費優先路由、Mac 資源退避、零支出、QUOTA_EXHAUSTED | CONFIRMED（離線測試，供應商為注入的假實作） |
| 通道白名單 fail-closed、密鑰不外洩 | CONFIRMED（離線測試） |
| 與真實 Ollama、Groq、Gemini、Compute Mesh 的連線 | NOT VERIFIED |
| 2019 Intel Mac 上的實際溫度與記憶體行為 | NOT VERIFIED |
| Telegram、Discord、LINE 的真實 webhook | REQUIRES TEST |
| 接入暗星現有系統 | BLOCKED（需開創者核准） |


## 6. Wave 2：自主執行引擎（TASK-DARKSTAR-CLAW-2）

這裡所說的自主，是工程上的組合，不是不受限制的自行行動：目標驅動循環、持久化的本地 Markdown 記憶、心跳排程、分級沙盒，以及子代理調度。每一步仍受核准閘門與 ZERO_SPEND_POLICY 約束。

| 元件 | 檔案 | 說明 |
|---|---|---|
| 分級工具執行 | `modules/darkstar-claw-gateway/tool-runner.mjs` | `safe_read` 可自主讀取。`local_write` 只能寫入 workspaceRoot，`../`、工作區外的絕對路徑、符號連結逃逸都會回 `PATH_TRAVERSAL_BLOCKED`。`high_risk`（刪除、對外訊息、資料庫寫入、付費 API）預設 `ask` 或 `deny`，未核准時回 `APPROVAL_REQUIRED` 或 `HIGH_RISK_DENIED`。每次呼叫寫入稽核紀錄，並遮蔽金鑰、token、密碼。 |
| 目標循環 | `modules/darkstar-claw-gateway/autonomy-loop.mjs` | Plan → Execute → Verify → Remember。結論寫回本地 `MEMORY.md`。超過 `maxSteps` 回 `STOPPED_MAX_STEPS`。相同工具與參數重複超過門檻回 `STOPPED_LOOP_DETECTED`。模型路由回 `QUOTA_EXHAUSTED` 時暫停為 `PAUSED_QUOTA`，不改用付費模型。工具要求核准時暫停為 `WAITING_APPROVAL`，並把 checkpoint 寫入記憶。 |
| 心跳 | `modules/darkstar-claw-gateway/heartbeat-scheduler.mjs`、`personas/darkstar/HEARTBEAT.md` | 解析間隔與檢查清單。有待辦才呼叫自主循環。沒有待辦時回 `IDLE_SILENT`，模型呼叫為 0。提供 `runOnce()` 與 `start()`／`stop()`。 |
| 子代理 | `modules/darkstar-claw-gateway/subagent-orchestrator.mjs` | `sessions_spawn` 只允許主代理 `darkstar` 或設定為 orchestrator 的代理。目標必須在 `subagents.allowAgents`，否則 `SUBAGENT_NOT_ALLOWLISTED`。超過深度回 `MAX_DEPTH_EXCEEDED`。呼叫鏈形成循環回 `SUBAGENT_CYCLE_DETECTED`。 |
| 本機入口 | `modules/darkstar-claw-gateway/cli.mjs` | 見下一節。 |

## 7. CLI

```bash
node modules/darkstar-claw-gateway/cli.mjs --dry-run
node modules/darkstar-claw-gateway/cli.mjs --heartbeat-once
node modules/darkstar-claw-gateway/cli.mjs --serve
```

- `--dry-run`：檢查設定、載入 `SOUL.md` 與 `HEARTBEAT.md`，輸出 JSON，成功時結束碼 0，不發出外部網路請求。
- `--heartbeat-once`：在本機執行一次心跳後結束。
- `--serve`：預設只綁 `127.0.0.1`。非 loopback 且沒有 token 時拒絕啟動。

## 8. Wave 2 狀態

| 項目 | 狀態 |
|---|---|
| safe_read、受限 local_write、路徑穿越與符號連結逃逸阻擋 | CONFIRMED（離線測試） |
| 未核准 high_risk 回 APPROVAL_REQUIRED；明確核准後允許；deny 模式回 HIGH_RISK_DENIED | CONFIRMED（離線測試） |
| 稽核紀錄不含測試用密鑰 | CONFIRMED（離線測試） |
| Plan → Execute → Verify → Remember 並寫入 MEMORY.md | CONFIRMED（離線測試） |
| STOPPED_LOOP_DETECTED、STOPPED_MAX_STEPS、PAUSED_QUOTA、WAITING_APPROVAL | CONFIRMED（離線測試） |
| 有待辦時心跳觸發循環；閒置時 IDLE_SILENT 且模型呼叫 0 | CONFIRMED（離線測試） |
| 子代理白名單、循環、深度限制 | CONFIRMED（離線測試） |
| cli.mjs --dry-run 結束碼 0 | CONFIRMED（離線測試） |
| 真實模型規劃品質 | NOT VERIFIED |
| --serve 長時間執行與 --heartbeat-once 在使用者 Mac 上的行為 | REQUIRES TEST |
| 接入暗星現有線上語音／影片、曙光、天衡、協作池 | BLOCKED（需開創者核准） |


## 9. Wave 3：內建技能、本機 Ollama 轉接器、iPhone 控制台（TASK-DARKSTAR-CLAW-3）

| 元件 | 檔案 | 說明 |
|---|---|---|
| 本地筆記技能 | `modules/darkstar-claw-gateway/skills/local-notes-memory/SKILL.md` | 整理本地 Markdown 記憶。只讀解析，沒有可執行區塊。 |
| 目標拆解技能 | `modules/darkstar-claw-gateway/skills/task-planner-checklist/SKILL.md` | 拆解目標並追蹤檢查清單。高風險步驟仍須核准。 |
| 算力池健康檢查 | `modules/darkstar-claw-gateway/skills/compute-pool-health-check/SKILL.md` | 唯讀。只有 `ONLINE_VERIFIED` 視為可用。零寫入、零刪除。 |
| Ollama 轉接器 | `modules/darkstar-claw-gateway/providers/ollama-adapter.mjs` | 預設 `http://127.0.0.1:11434/api/chat`。只允許 `127.0.0.1`、`localhost`、`[::1]`。其他主機回 `NON_LOOPBACK_OLLAMA_BLOCKED`，不送出請求。`options.num_thread` 預設且上限為 2，`stream: false`，預設逾時 15 秒。失敗回 `OLLAMA_UNAVAILABLE`、`OLLAMA_TIMEOUT` 或 `OLLAMA_HTTP_ERROR`，不改用付費模型。可作為 `model-router` 的 ollama provider。 |
| 本機控制台 | `modules/darkstar-claw-gateway/console-ui.mjs` | 單一頁面，HTML/CSS/JS 全部內嵌。無 CDN、無外部字型、無建置步驟。手機優先，按鈕至少 48px。 |

### 控制台路由
`cli.mjs --serve` 預設綁 `127.0.0.1`，並掛上控制台：

- `GET /`：控制台頁面。回應含 `Content-Security-Policy`、`X-Content-Type-Options: nosniff`、`X-Frame-Options: DENY`、`Referrer-Policy: no-referrer`。
- `GET /api/status`
- `GET /api/skills`：列出內建 `SKILL.md`。
- `GET /api/memory`：讀取本地 Markdown 記憶。
- `POST /api/goals`：送出目標，執行 Plan → Execute → Verify → Remember。高風險目標回 `WAITING_APPROVAL`。
- `POST /api/approvals/:id`：`decision` 為 `approve` 或 `reject`。
- `POST /api/heartbeat`：執行一次心跳。

控制台的目標規劃目前使用本機確定性規劃器，不呼叫外部模型。Ollama 轉接器已可被模型路由呼叫，但尚未接到控制台的規劃流程。

### Tailscale 與權杖
若要把控制台綁到非 loopback 位址（例如 Tailscale IP），必須提供非空權杖，否則拒絕啟動，代碼 `NON_LOOPBACK_TOKEN_REQUIRED`。之後每個請求都要帶 `Authorization: Bearer <token>`。預設仍是 `127.0.0.1`。

## 10. Wave 3 狀態

| 項目 | 狀態 |
|---|---|
| 三個內建 SKILL.md 可解析，且沒有未驗證的可執行區塊 | CONFIRMED（離線測試） |
| Ollama 轉接器對本機 mock `/api/chat` 送出 POST，且 `num_thread` 為 2 | CONFIRMED（本機 loopback mock） |
| 非 loopback Ollama URL 被拒絕，且沒有送出請求 | CONFIRMED（離線測試） |
| HTTP 500 與逾時分別回 OLLAMA_HTTP_ERROR、OLLAMA_TIMEOUT，沒有付費備援 | CONFIRMED（本機 loopback mock） |
| GET / 回 200、text/html、安全標頭，且沒有外部 script 或 CDN | CONFIRMED（本機 loopback） |
| /api/skills、/api/goals、核准與拒絕、/api/heartbeat | CONFIRMED（本機 loopback） |
| 非 loopback 控制台沒有權杖時拒絕，有權杖時未授權請求回 401 | CONFIRMED（本機測試，綁定 0.0.0.0） |
| 真實本機 Ollama 行程 | NOT VERIFIED |
| iPhone 經 Tailscale 開啟控制台 | REQUIRES TEST |
| 控制台規劃改接真實 Ollama | NOT VERIFIED |
| 接入暗星現有線上系統 | BLOCKED（需開創者核准） |


## 11. Wave 4：真實模型規劃、磁碟持久化與核准後的真實刪除（TASK-DARKSTAR-CLAW-4）

控制台不再使用寫死的規則規劃器。`POST /api/goals` 與心跳都經過 `model-router.mjs` 與 `providers/ollama-adapter.mjs`。模型必須回傳 JSON 行動計畫，可以是純 JSON，也可以包在 JSON 圍欄裡。無法解析時回 `PLAN_INVALID`，不會自行編造步驟。每個步驟再交給 `tool-runner.mjs`。

模型不可用時回 `PAUSED_QUOTA`，並在 `reason` 標示 `MODEL_UNAVAILABLE`。不會改用付費模型，也不會假裝規劃成功。

### 啟動參數
```bash
node modules/darkstar-claw-gateway/cli.mjs --serve --data-dir ./darkstar-claw-data --ollama-url http://127.0.0.1:11434/api/chat
node modules/darkstar-claw-gateway/cli.mjs --serve --token <token>
```

- `--data-dir`：所有執行狀態寫在這個目錄。
- `--ollama-url` 或環境變數 `DARKSTAR_OLLAMA_URL`：只接受 loopback。`options.num_thread` 為 2。
- `--token`：只要設定了非空權杖，即使綁在 `127.0.0.1`，所有路由都要帶 `Authorization: Bearer <token>`，否則 HTTP 401。比對使用 constant-time。非 loopback 且沒有權杖時，仍然拒絕啟動。

### 資料目錄
- `agents/darkstar/MEMORY.md`：本地記憶，經 `memory-store.mjs`。
- `audit.jsonl`：只追加的稽核紀錄，已遮蔽密鑰。
- `approvals.json`：等待中與已處理的高風險核准。
- `workspace/`：沙盒筆記。

`write_note` 若沒有指定檔名，會寫入 `workspace/notes/<timestamp>-<taskId>.md`，不會每次覆蓋同一個 `notes/goal.md`。

核准 `delete_note` 後，會在路徑檢查通過後用 `fs.unlink` 真正刪除沙盒內的檔案。核准與拒絕都會寫回 `MEMORY.md`、追加 `audit.jsonl`，並更新 `approvals.json`。

`GET /api/audit` 回傳已保存的稽核紀錄。控制台頁面有稽核紀錄區塊。

`POST /api/goals` 若 JSON 損壞回 HTTP 400 `INVALID_JSON`。目標缺少或只有空白回 HTTP 400 `EMPTY_GOAL`。不會改跑預設目標。

## 12. Wave 4 狀態

| 項目 | 狀態 |
|---|---|
| 控制台規劃經 model-router 與本機 mock Ollama，`num_thread` 為 2 | CONFIRMED（本機 loopback mock） |
| 模型不可用時不假裝規劃成功 | CONFIRMED（離線測試，狀態 PAUSED_QUOTA，reason MODEL_UNAVAILABLE） |
| 損壞 JSON 與空白目標回 HTTP 400 | CONFIRMED（離線測試） |
| 筆記檔名不互相覆蓋 | CONFIRMED（離線測試） |
| 同一 data-dir 重啟後 MEMORY、audit、approvals、workspace 筆記仍在 | CONFIRMED（離線測試） |
| 核准後真正刪除沙盒檔案，拒絕則保留 | CONFIRMED（離線測試） |
| GET /api/audit 回傳已保存且已遮蔽的紀錄 | CONFIRMED（離線測試） |
| loopback 設定權杖後，缺少或錯誤的 Bearer 回 401 | CONFIRMED（離線測試） |
| 真實本機 Ollama 模型的規劃品質 | NOT VERIFIED |
| iPhone 經 Tailscale 使用控制台 | REQUIRES TEST |
| 接入暗星現有線上系統 | BLOCKED（需開創者核准） |


## 13. Wave 6：選擇啟用的唯讀工具（TASK-DARKSTAR-CLAW-6）

| 項目 | 說明 |
|---|---|
| `fetch_public_url` | 預設關閉。`cli.mjs --serve --enable-web` 才啟用。只允許 https。阻擋私有位址、localhost、.local、.internal，並檢查 DNS 解析結果。重新導向最多 2 次，每跳重查。回應上限 256 KB，逾時 10 秒。純文字最多 4000 字。 |
| `github_read_base1` | 預設關閉。`--enable-github-read` 才啟用。只允許 `m9wmtcb782-arch/AIVAULT`。其他儲存庫回 `REPO_FORBIDDEN`。只允許 `list_open_prs`、`list_open_issues`、`get_repo_summary`。 |
| 控制台 | `POST /api/tools`，內容 `{ "tool": "...", "args": {} }`。未啟用時回 `TOOL_DISABLED`，並寫入 `audit.jsonl`。 |
| 技能 | `skills/web-research/SKILL.md`、`skills/base1-github-patrol/SKILL.md`。 |
| Mac 啟動腳本 | `scripts/start-mac-local.sh`。只保存在儲存庫，沒有在使用者的 Mac 上執行。預設 `127.0.0.1:18789`。若沒有權杖，產生 32-byte hex 並存到 `~/.darkstar-claw-data/.gateway-token`，權限 600，不印出權杖。設定 `OLLAMA_NUM_THREAD=2`。Linux 上略過 macOS 的 vm_stat／sysctl。內含註解掉的 Tailscale HTTPS 範例。 |

## 14. Wave 6 狀態

| 項目 | 狀態 |
|---|---|
| 兩個工具預設 TOOL_DISABLED，且寫入稽核 | CONFIRMED（離線測試） |
| SSRF 與協定阻擋，且沒有送出請求 | CONFIRMED（離線測試） |
| 本機 mock 擷取文字、256 KB、重新導向次數、重新導向後的 SSRF | CONFIRMED（本機 loopback mock） |
| Base 2 與其他儲存庫 REPO_FORBIDDEN，未知動作 ACTION_NOT_ALLOWED | CONFIRMED（離線測試） |
| mock GitHub 三個唯讀動作 | CONFIRMED（本機 loopback mock） |
| 兩個新 SKILL.md 可解析，內建技能共 5 個 | CONFIRMED（離線測試） |
| bash -n start-mac-local.sh | CONFIRMED |
| 真實公開網站與真實 GitHub API | NOT VERIFIED |
| 在 2019 Intel Mac 上執行 start-mac-local.sh | REQUIRES TEST |
| 接入暗星現有線上系統 | BLOCKED（需開創者核准） |


## 15. Wave 7：免費雲端、通道、主機工具與 MCP（TASK-DARKSTAR-CLAW-7）

| 模組 | 預設 | 說明 |
|---|---|---|
| `adapters/free-cloud-adapter.mjs` | 關閉，`--enable-free-cloud` 啟用 | Groq 與 Gemini 免費層。金鑰只從 `GROQ_API_KEY`、`GEMINI_API_KEY` 讀取，不寫入紀錄。順序是本機 Ollama，然後免費 Groq，然後免費 Gemini。429、缺金鑰或連不上時不改用付費 API。模型路由在全部失敗時仍回 `code: QUOTA_EXHAUSTED`，並加上 `status: PAUSED_QUOTA`、`paid_fallback: false`。 |
| `channels/channel-hub.mjs` | 關閉，`--enable-channels` 啟用 | Telegram、LINE、Discord。允許的傳送者來自 `ALLOWED_SENDER_IDS`。LINE 以 HMAC-SHA256 驗證 `X-Line-Signature`。未啟用回 `CHANNELS_DISABLED`，不在名單回 `SENDER_NOT_ALLOWED`，簽章錯誤回 `INVALID_SIGNATURE`。允許的訊息會進入自主循環，高風險動作仍停在 `WAITING_APPROVAL`。 |
| `tools/host-execution-tools.mjs` | 沒有 `--allow-host-root` 時檔案工具關閉；shell 需 `--enable-shell` | `host_file_read` 為低風險。`host_file_write` 需核准。路徑以 realpath 限制在允許根目錄內，並阻擋 `.env`、金鑰、token 等敏感檔名。`host_shell_exec` 使用 `spawn` 且 `shell: false`，逾時 15 秒，輸出上限 32KB。`ls`、`pwd`、`git status`、`git log -n <N>`、`node --version` 可直接執行。其他指令需核准。破壞性指令與 shell 特殊字元回 `COMMAND_FORBIDDEN`。 |
| `tools/mcp-bridge.mjs` | 關閉，`--enable-mcp` 啟用 | JSON-RPC 2.0 的 `tools/list` 與 `tools/call`。預設風險為 high，呼叫前需核准。 |

控制台另有 `POST /api/channels/telegram|line|discord`。

## 16. Wave 7 狀態

| 項目 | 狀態 |
|---|---|
| 免費雲端預設關閉；mock 上 Groq 成功、Groq 429 後 Gemini 成功、兩者 429 回 PAUSED_QUOTA | CONFIRMED（本機 loopback mock） |
| 通道預設關閉、名單、LINE 簽章、高風險仍待核准 | CONFIRMED（離線測試） |
| 主機檔案讀寫、路徑逃逸、敏感檔名、shell 允許清單與禁止指令 | CONFIRMED（暫存目錄與本機 spawn） |
| MCP mock 的 tools/list 與需核准的 tools/call | CONFIRMED（本機 loopback mock） |
| 真實 Groq、Gemini、Telegram、LINE、Discord、外部 MCP | NOT VERIFIED |
| 在使用者 Mac 上執行主機工具 | REQUIRES TEST |
| 接入暗星現有線上系統 | BLOCKED（需開創者核准） |


## 17. Wave 8：瀏覽器快照、記憶檢索與能力摘要（TASK-DARKSTAR-CLAW-8）

| 項目 | 說明 |
|---|---|
| `tools/browser-tool.mjs` | `browser_snapshot` 預設關閉，`--enable-browser` 才啟用。沿用唯讀網路工具的 SSRF 檢查。可用系統的 chromium 或 google-chrome，以 headless 取得 DOM 與截圖。沒有瀏覽器且沒有測試用 runner 時回 `BROWSER_UNAVAILABLE`，不會假裝有截圖。文字最多 4000 字。 |
| `memory/memory-index.mjs` | 索引 `agents/darkstar/MEMORY.md` 與 `workspace/notes/*.md`。中文用相鄰兩字，英文轉小寫，以 BM25 排序。工具 `search_memory` 只讀。 |
| `GET /api/memory/search?q=` | 沿用 Bearer 權杖與 CORS 白名單。 |
| 自主循環 | 規劃前把最多 3 段相關記憶放進 `memorySnippets`。 |
| `capabilities` | `GET /health` 與 `GET /api/state` 回傳 freeCloud、web、githubRead、hostRootsCount、shell、mcp、browser、channels。不含路徑、權杖或金鑰。 |

## 18. Wave 8 狀態

| 項目 | 狀態 |
|---|---|
| browser_snapshot 預設關閉、SSRF 阻擋、無瀏覽器時 BROWSER_UNAVAILABLE、mock runner 寫出 PNG | CONFIRMED（離線測試） |
| 中英文記憶檢索排序、搜尋端點 401／200、自主循環注入最多 3 段 | CONFIRMED（離線測試） |
| capabilities 八個欄位且不含路徑或權杖 | CONFIRMED（離線測試） |
| 真實系統瀏覽器截圖 | NOT VERIFIED |
| 接入暗星現有線上系統 | BLOCKED（需開創者核准） |


## 19. Wave 9：受控電子郵件與一鍵驗證（TASK-DARKSTAR-CLAW-9）

- `tools/email-tool.mjs`：`draft_email` 只把草稿寫到 `<dataDir>/drafts/`，不連線。`send_email` 預設關閉，需 `--enable-email`。收件者必須在 `--allow-email-to` 名單內。即使啟用，也一律先停在 `WAITING_APPROVAL`。SMTP 設定只從 `DARKSTAR_SMTP_HOST`、`DARKSTAR_SMTP_PORT`、`DARKSTAR_SMTP_USER`、`DARKSTAR_SMTP_PASS`、`DARKSTAR_EMAIL_FROM` 讀取，不寫入稽核紀錄。
- `capabilities.email` 出現在 `GET /health` 與 `GET /api/state`。
- 技能：`skills/email-correspondence/SKILL.md`。
- `scripts/verify-all.sh`：執行 node --test、deno check、bash -n，並確認沒有 node_modules。
- 發布檢查清單：`docs/DARKSTAR_CLAW_RELEASE_CHECKLIST.md`。

| 項目 | 狀態 |
|---|---|
| 草稿寫入 json 與 md | CONFIRMED（離線測試） |
| 寄信預設關閉、名單外拒絕、核准前不寄、拒絕不寄、核准後 mock 寄一次 | CONFIRMED（離線測試） |
| 真實 SMTP | NOT VERIFIED |


## 20. Wave 10（TASK-DARKSTAR-CLAW-10）
- `start-mac-local.sh` 會把額外參數以 `"$@"` 轉交給 `cli.mjs --serve`。
- 規劃前提示包含 `SOUL.md`、最多 3 段相關記憶，以及已載入技能（含 `email-correspondence`）。模型回傳的 `draft_email` 步驟會經 `tool-runner.mjs` 寫入草稿。

| 項目 | 狀態 |
|---|---|
| 啟動腳本參數轉交 | CONFIRMED |
| Mock Ollama 電子郵件草稿流程 | CONFIRMED |
| 本機合併演練零衝突 | CONFIRMED |
| 真實 SMTP | NOT VERIFIED |
| 真實 Mac 執行 | REQUIRES TEST |


## 21. Wave 11：經驗資料與草稿箱（TASK-DARKSTAR-CLAW-11）
- `memory/experience-store.mjs`：目標結束與核准、拒絕時，寫入 `datasets/experiences.jsonl`，並追加 `agents/darkstar/LESSONS.md`。寫入前會遮蔽金鑰、token、密碼。
- `memory-index.mjs` 也索引 `LESSONS.md`。
- `GET /api/drafts`：依時間新到舊列出草稿。
- `GET /api/experiences/stats`：回傳經驗統計。
- 兩個端點都沿用 Bearer 權杖與 CORS 白名單。

| 項目 | 狀態 |
|---|---|
| 經驗與教訓寫入、密鑰遮蔽、LESSONS.md 可檢索 | CONFIRMED（離線測試） |
| 草稿與統計端點的 401／200 | CONFIRMED（離線測試） |


## 22. Wave 12：持久化定時任務（TASK-DARKSTAR-CLAW-13）
- `scheduler/cron-store.mjs` 把任務存在 `<dataDir>/jobs.json`，重啟後仍在。
- 欄位：`id, name, goal, intervalMinutes, enabled, lastRunAt, nextRunAt, lastOutcome, createdAt`。
- `intervalMinutes` 必須是大於等於 5 的有限數字，否則 HTTP 400。
- 心跳每次會執行已啟用且到期的任務，並寫入 `audit.jsonl`。高風險步驟仍停在 `WAITING_APPROVAL`，額度不足仍是 `PAUSED_QUOTA` 且 `paid_fallback: false`。
- `GET /api/jobs`、`POST /api/jobs`、`POST /api/jobs/:id/toggle`、`POST /api/jobs/:id/delete` 沿用 Bearer 權杖與 CORS 白名單。

| 項目 | 狀態 |
|---|---|
| 任務持久化、心跳執行、暫停後不執行、刪除、400、401 | CONFIRMED（離線測試） |


## 23. Wave 13：read_inbox 與排程安全（TASK-DARKSTAR-CLAW-14）
- `read_inbox` 預設關閉，需 `--enable-email-read`。
- 必須有 `--allow-email-from`，否則回 `ALLOWLIST_REQUIRED`。
- 只回傳允許名單內的寄件者。每封標記 `untrusted_content: true`，內文最多 4,000 字。
- 使用 `EXAMINE INBOX` 與 `BODY.PEEK[]`，不修改信箱。
- IMAP 密碼只從環境變數讀取。
- `capabilities.emailRead` 出現在 `/health` 與 `/api/state`。
- 到期排程若停在 `WAITING_APPROVAL`，會建立待核准紀錄，並推進 `nextRunAt`，避免立刻重跑。

| 項目 | 狀態 |
|---|---|
| 排程 WAITING_APPROVAL、PAUSED_QUOTA、loopback IMAP 允許名單與截斷 | CONFIRMED（離線測試） |
| 真實 IMAP 伺服器 | NOT VERIFIED |


## 24. Wave 14：資料目錄單例鎖（TASK-DARKSTAR-CLAW-15）
- `runtime/instance-lock.mjs` 使用 `<dataDir>/.gateway.lock`，內容為 `{ pid, startedAt }`。
- 以 `wx` 獨占建立。若鎖已存在且 PID 仍存活，回 `DATA_DIR_LOCKED`。
- 若 PID 已結束或鎖檔損壞，清除舊鎖後重新取得，`staleCleaned: true`。
- `release()` 只在鎖仍屬於自己的 PID 時刪除。
- `cli.mjs --serve` 在啟動 HTTP 之前取得鎖。收到 SIGINT 或 SIGTERM 時關閉伺服器、停止心跳計時器、釋放鎖，並以 0 結束。

| 項目 | 狀態 |
|---|---|
| 存活鎖阻擋、過期鎖清理、CLI 第二實例拒絕、SIGTERM 釋放 | CONFIRMED（離線測試） |
