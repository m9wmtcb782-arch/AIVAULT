# 暗星 Claw 發布檢查清單

本文件只整理檢查項目，不代表已經合併或部署。

## 1. 合併順序
1. 先審閱 Draft PR #505（`feat/darkstar-claw-gateway`）。這個分支相對 `origin/main` 只新增檔案。
2. 再審閱 Draft PR #506（`feat/darkstar-claw-city-command-deck`）。這個分支只新增 `modules/darkstar-claw-gateway/city-command-deck.js`，並在 `aivault-town.html` 保留原本那一行掛載。
3. 兩個分支都從同一個 `origin/main` 出發，新增的模組路徑不重疊，因此預期沒有衝突。
4. 合併需要開創者核准。目前兩個 PR 都維持草稿。

狀態：本機合併演練 CONFIRMED。

## 2. Mac 啟動
```bash
./modules/darkstar-claw-gateway/scripts/start-mac-local.sh
```
預設綁定 `127.0.0.1:18789`。

可選旗標（加在啟動命令後面，或直接用於 `cli.mjs --serve`）：
- `--enable-web`
- `--enable-github-read`
- `--enable-free-cloud`
- `--enable-channels`
- `--enable-shell`
- `--enable-mcp`
- `--enable-browser`
- `--enable-email`
- `--allow-email-to <addr>`
- `--allow-host-root <path>`

`start-mac-local.sh` 目前不會自動轉傳這些旗標。若要啟用，需直接執行 `node modules/darkstar-claw-gateway/cli.mjs --serve` 並加上旗標。

## 3. Tailscale HTTPS（iPhone）
```bash
# tailscale serve --bg https / http://127.0.0.1:18789
```
這一步需要使用者自己在 Mac 上確認後執行。

## 4. 驗證
```bash
./modules/darkstar-claw-gateway/scripts/verify-all.sh
```

## 5. 狀態
| 項目 | 狀態 |
|---|---|
| PR #505 相對 origin/main 只有新增檔案 | CONFIRMED |
| PR #506 的 aivault-town.html 維持一行掛載 | CONFIRMED（前一波檢查） |
| 兩個 PR 合併時零衝突 | NOT VERIFIED |
| 離線測試與 verify-all.sh | 以本次執行結果為準 |
| 真實 SMTP 寄信 | NOT VERIFIED |
| Mac 啟動腳本 | REQUIRES TEST |
| iPhone 經 Tailscale 連線 | REQUIRES TEST |
| 合併與部署 | BLOCKED（需開創者核准） |


## 6. Wave 10 更新（TASK-DARKSTAR-CLAW-10）
| 項目 | 狀態 |
|---|---|
| start-mac-local.sh 以 "$@" 轉交可選旗標 | CONFIRMED（腳本內容與 bash -n；未在 Mac 上執行） |
| 本機合併演練：PR #505 與 PR #506 合入 origin/main，0 衝突，verify-all.sh 與 city-command-deck.js node --check 通過，暫存分支已刪除 | CONFIRMED |
| 自主規劃提示包含 SOUL.md、相關記憶、email-correspondence，並由模型計畫寫出 draft_email 草稿（Mock Ollama） | CONFIRMED |
| 真實 SMTP | NOT VERIFIED |
| 真實 Mac 執行 | REQUIRES TEST |
| iPhone 經 Tailscale | REQUIRES TEST |
| 正式合併與部署 | BLOCKED（需開創者核准） |


## 7. Wave 11（TASK-DARKSTAR-CLAW-11）
| 項目 | 狀態 |
|---|---|
| 經驗資料、LESSONS.md、GET /api/drafts、GET /api/experiences/stats | CONFIRMED（離線測試） |
| 真實 SMTP | NOT VERIFIED |
| 真實 Mac 執行 | REQUIRES TEST |
| iPhone 經 Tailscale | REQUIRES TEST |
| 正式合併與部署 | BLOCKED（需開創者核准） |


## 8. Wave 12（TASK-DARKSTAR-CLAW-13）
| 項目 | 狀態 |
|---|---|
| 持久化定時任務與 /api/jobs | CONFIRMED（離線測試） |
| 真實 Mac 長時間排程 | REQUIRES TEST |
| 正式合併與部署 | BLOCKED（需開創者核准） |


## 9. Wave 13（TASK-DARKSTAR-CLAW-14）
| 項目 | 狀態 |
|---|---|
| read_inbox 預設關閉、允許名單、截斷、密碼不外洩 | CONFIRMED（離線測試） |
| 排程遇到 WAITING_APPROVAL 與 PAUSED_QUOTA | CONFIRMED（離線測試） |
| 真實 IMAP | NOT VERIFIED |
| 正式合併與部署 | BLOCKED（需開創者核准） |


## 10. Wave 14（TASK-DARKSTAR-CLAW-15）
| 項目 | 狀態 |
|---|---|
| 資料目錄單例鎖與優雅關閉 | CONFIRMED（離線測試） |
| 真實 Mac 上的 SIGTERM | REQUIRES TEST |
| 正式合併與部署 | BLOCKED（需開創者核准） |


## 11. Wave 15（TASK-DARKSTAR-CLAW-16）
| 項目 | 狀態 |
|---|---|
| 請求本文上限 256 KB，超過回 HTTP 413 PAYLOAD_TOO_LARGE | CONFIRMED（離線測試） |
| 受保護端點缺少或錯誤 Bearer 皆回 401 | CONFIRMED（離線測試） |
| 不允許的 Origin 不回 Access-Control-Allow-Origin，OPTIONS 回 403 | CONFIRMED（離線測試） |
| 路徑穿越、編碼穿越與 .env / .gateway-token 被拒絕 | CONFIRMED（離線測試） |
| verify-all.sh：node --test 69/69，deno check 38，bash -n 2，node_modules 0 | CONFIRMED |
| 本機合併試跑 #505 再 #506：0 衝突，合併後 verify-all 同樣通過 | CONFIRMED |
| city-command-deck.js：node --check 通過；innerHTML、eval(、new Function、外部 CDN、硬編碼密鑰皆為 0 | CONFIRMED |
| 暫存分支 tmp/merge-trial-505-506-w15 已刪除，origin/main 未修改 | CONFIRMED |
| 正式合併與部署 | BLOCKED（需開創者核准） |


## 12. Wave 15 補充（TASK-DARKSTAR-CLAW-17）
| 項目 | 狀態 |
|---|---|
| chunked Transfer-Encoding、無 Content-Length、超過 256 KB 回 413 | CONFIRMED（離線測試） |
| 開創者快速上手 | 見 [DARKSTAR_CLAW_QUICKSTART_ZH.md](./DARKSTAR_CLAW_QUICKSTART_ZH.md) |
| 真實 Mac 與 iPhone Tailscale | REQUIRES TEST |
| 正式合併與部署 | BLOCKED（需開創者核准） |


## 13. 截至 Wave 26 的功能與安全矩陣（TASK-DARKSTAR-CLAW-27）

| 項目 | 內容 | 狀態 |
|---|---|---|
| Core Gateway | 本機 console / gateway HTTP 控制面 | CONFIRMED（離線測試） |
| Memory / BM25 Index | 本機記憶檢索 | CONFIRMED（離線測試） |
| Experience Store | 經驗與教訓統計 | CONFIRMED（離線測試） |
| Cron Scheduler | 持久化定時任務與 /api/jobs | CONFIRMED（離線測試） |
| Instance Lock 與優雅關閉 | 資料目錄單例鎖 | CONFIRMED（離線測試） |
| 256 KB Body Cap | 含 chunked 請求，超過回 413 | CONFIRMED（離線測試） |
| Constant-time Bearer 與 CORS | 允許清單；預檢方法為 GET, POST, DELETE, OPTIONS | CONFIRMED（離線測試） |
| Free Cloud Adapter | Groq openai/gpt-oss-20b 與 Gemini gemini-2.5-flash；額度用盡為 PAUSED_QUOTA，paid_fallback: false | CONFIRMED（離線測試） |
| Mail Presets | mail-presets.mjs：Gmail / Outlook / Custom | CONFIRMED（離線測試） |
| SMTP 與唯讀 IMAP | 純 Node SMTP 465/587，IMAP 993 | CONFIRMED（loopback mock） |
| 郵件診斷 | scripts/check-mail-config.mjs，只顯示 set (len=N) 或 missing | CONFIRMED（離線測試） |
| JSONL Session | session-store.mjs 與 /api/sessions | CONFIRMED（離線測試） |
| Daily Briefing | briefing-builder.mjs、/api/briefing?format=json\|md、skills/daily-briefing/SKILL.md；內建技能共 7 個 | CONFIRMED（離線測試） |
| 主機資源保護 | resource-guard.mjs；macOS sysctl 與 Linux /proc/meminfo swap 解析；start-mac-local.sh 預設 DARKSTAR_RESOURCE_GUARD=1 | CONFIRMED（離線測試；Mac 實機未跑） |
| City Command Deck | PR #506 city-command-deck.js：能力狀態、主機保護卡片、工作階段切換、每日簡報預覽與複製、草稿、任務、記憶檢索、成長統計 | CONFIRMED（靜態檢查；瀏覽器未實測） |
| Deck DOM 安全 | 0 innerHTML、0 eval、0 CDN | CONFIRMED（靜態掃描，前波） |
| aivault-town.html | 相對 origin/main 維持 1 行 script 掛載 | CONFIRMED（前波與本波合併前檢查） |

## 14. 開創者核准後的建議合併順序

1. PR #500
2. PR #505
3. PR #506

回滾只用個別 git revert，不重建資料庫，不新增 Edge Function。以下命令只在核准合併之後、且需要撤回時使用：

- 撤回 PR #506：`git revert -m 1 <PR-506-merge-commit>`
- 撤回 PR #505：`git revert -m 1 <PR-505-merge-commit>`
- 撤回 PR #500：`git revert -m 1 <PR-500-merge-commit>`

若尚未產生 merge commit，改為對該 PR 的提交做 `git revert <commit>`。不要 force push main。

## 15. 誠實狀態

| 項目 | 狀態 |
|---|---|
| 離線測試、靜態稽核、本機 PostgreSQL 17.12、三個 PR 零衝突合併試跑 | CONFIRMED（以本波實際執行為準） |
| 真實 2019 Intel Mac 的 sysctl 與啟動腳本 | NOT VERIFIED / REQUIRES TEST |
| 真實 Gmail / Outlook SMTP 與 IMAP | NOT VERIFIED |
| 真實 iPhone Safari / Tailscale HTTPS 跨來源畫面 | NOT VERIFIED / REQUIRES TEST |
| 合併到 main 與正式部署 | BLOCKED（需開創者明示核准） |
