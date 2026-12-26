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
