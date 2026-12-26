# 暗星 Claw 快速上手（開創者用）

適用：2019 Intel MacBook Pro（8GB）與 iPhone（Tailscale）。以下指令請在 Mac 上自行執行。本文件不含任何真實帳號、密碼或金鑰。

## 1. 在 Mac 用一行指令啟動暗星

```bash
./modules/darkstar-claw-gateway/scripts/start-mac-local.sh
```

- 只綁定 `127.0.0.1:18789`，不對外公開。
- 若尚未有權杖，會自動產生隨機 32-byte token，存在資料目錄的 `.gateway-token`，權限 `chmod 600`。畫面不會印出 token。
- 設定 `OLLAMA_NUM_THREAD=2`，降低這台 8GB Intel Mac 過熱與記憶體壓力。
- 後面可以轉交選用開關，例如：

```bash
./modules/darkstar-claw-gateway/scripts/start-mac-local.sh \
  --enable-web \
  --enable-free-cloud \
  --enable-email \
  --allow-email-to <YOUR_EMAIL> \
  --enable-email-read \
  --allow-email-from <YOUR_EMAIL> \
  --allow-host-root <YOUR_ALLOWED_FOLDER>
```

未加對應開關時，網頁、免費雲端、寄信、收信與主機目錄都維持關閉。

## 2. 暗星專屬信箱：SMTP 與 IMAP 環境變數

請只用佔位符替換，不要把真實密碼寫進文件或提交到儲存庫。

Gmail 請使用「應用程式密碼」，不要用一般登入密碼。SMTP 可用 465（直接 TLS）或 587（STARTTLS）。IMAP 使用 993（TLS）。

```bash
export DARKSTAR_SMTP_HOST=smtp.gmail.com
export DARKSTAR_SMTP_PORT=465
export DARKSTAR_SMTP_USER=<YOUR_EMAIL>
export DARKSTAR_SMTP_PASS=<YOUR_APP_PASSWORD>
export DARKSTAR_EMAIL_FROM=<YOUR_EMAIL>

# 若改用 587：
# export DARKSTAR_SMTP_PORT=587

export DARKSTAR_IMAP_HOST=imap.gmail.com
export DARKSTAR_IMAP_PORT=993
export DARKSTAR_IMAP_USER=<YOUR_EMAIL>
export DARKSTAR_IMAP_PASS=<YOUR_APP_PASSWORD>
```

離線檢查信箱設定（不會連線，也不會印出密碼）：`node modules/darkstar-claw-gateway/scripts/check-mail-config.mjs`。

寄信仍須 `--enable-email` 與 `--allow-email-to`，而且要開創者核准。收信仍須 `--enable-email-read` 與 `--allow-email-from`。

## 3. iPhone 經 Tailscale HTTPS 連到協作城發布台

在 Mac 確認 Gateway 已在 `127.0.0.1:18789` 執行後，自行執行：

```bash
tailscale serve --bg https / http://127.0.0.1:18789
```

然後在 iPhone 打開 Tailscale 提供的 HTTPS 網址，進入協作城的暗星命令發布台：

1. 貼上 Mac 資料目錄 `.gateway-token` 裡的 token。
2. 測試連線。
3. 檢視能力燈、草稿箱、定時任務、記憶檢索與成長統計。

這些區塊是唯讀顯示。未連線時會顯示未連線，不會假裝已執行。

## 4. 免費額度停機與高風險核准

- 免費模型額度用完或回 HTTP 429 時，狀態是 `PAUSED_QUOTA`，且 `paid_fallback: false`。暗星不會改用付費 API。
- 模型名稱不存在或已下架時，會回 `MODEL_NOT_FOUND`，不要把它當成額度用完。
- 寄信、寫檔、刪檔與其他高風險指令會停在 `WAITING_APPROVAL`。必須由開創者在發布台或核准 API 明確核准後才執行。拒絕則不執行。

## 狀態

| 項目 | 狀態 |
|---|---|
| 啟動腳本與參數轉交 | 以儲存庫腳本為準 |
| 真實 Mac 啟動 | REQUIRES TEST |
| iPhone 經 Tailscale | REQUIRES TEST |
| 真實 Gmail SMTP / IMAP | NOT VERIFIED |
