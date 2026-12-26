# 暗星 Claw 發布檢查清單

本文件只整理檢查項目，不代表已經合併或部署。

## 1. 合併順序
1. 先審閱 Draft PR #505（`feat/darkstar-claw-gateway`）。這個分支相對 `origin/main` 只新增檔案。
2. 再審閱 Draft PR #506（`feat/darkstar-claw-city-command-deck`）。這個分支只新增 `modules/darkstar-claw-gateway/city-command-deck.js`，並在 `aivault-town.html` 保留原本那一行掛載。
3. 兩個分支都從同一個 `origin/main` 出發，新增的模組路徑不重疊，因此預期沒有衝突。
4. 合併需要開創者核准。目前兩個 PR 都維持草稿。

狀態：零衝突為 NOT VERIFIED（尚未實際合併演練）。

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
