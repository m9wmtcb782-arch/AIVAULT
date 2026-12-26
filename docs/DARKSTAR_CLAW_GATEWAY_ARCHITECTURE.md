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
