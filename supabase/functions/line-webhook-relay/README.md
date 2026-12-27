# line-webhook-relay（第一基地 LINE 轉接 + 電話秘書語音中繼）

狀態：**NOT VERIFIED**。本目錄是既有已部署函式 `line-webhook-relay` 的原始碼補強，**沒有新增任何 Edge Function**，本次也**沒有部署**。

注意：`origin/main` 原本沒有這個目錄；既有部署版本只存在於歷史分支 `origin/deploy/line-relay-20261101`。本目錄保留該版本的合約，並加上新路由。

## 路由

| 方法 | 路徑 | 說明 |
| --- | --- | --- |
| POST | `/` 或 `/webhook` | 既有合約：驗證 `X-Line-Signature`（HMAC-SHA256，`LINE_CHANNEL_SECRET`），寫入 `line_inbox`，回 200 `{}`。新增：以免費 Reply API 即時回覆；回覆成功後標記該筆已取用。簽章錯誤或缺密鑰回 401；本文超過 65536 字元回 413。 |
| GET / POST | `/pull` | 既有合約：`x-relay-secret` 對照 `RELAY_POLL_SECRET`（相容 `LINE_RELAY_SECRET` / `RELAY_SECRET`），回傳未取用事件並標記。錯誤或缺密鑰回 401。 |
| GET / POST | `/intake`、`/intake/pending`、`/intake/:id/mark-replied` | 電話秘書雲端建檔（沿用 `darkstar-phone-line-notify/intake-handler.mjs`）。 |
| GET | `/voice-ws` | 電話秘書 Gemini Live 語音中繼（WebSocket）。 |
| OPTIONS | 任意 | 204，CORS 只允許 GitHub Pages 與 localhost / 127.0.0.1。 |

## /voice-ws 語音中繼

- 前端網址：`wss://clcddygkaaqqtsbswgdf.supabase.co/functions/v1/line-webhook-relay/voice-ws`
- 上游：`wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent?key=...`，金鑰只在後端使用，不會送到前端。
- 設定：模型 `gemini-3.1-flash-live-preview`、語音 `Kore`、`responseModalities: ["AUDIO"]`、輸入與輸出語音轉寫、AIVAULT 電話秘書繁中系統指示（禮貌問候、個資法錄音告知、引導提供姓名／聯絡電話／聯絡信箱／留言／需求／需要解決的事情、絕不簽約或承諾金額）。
- Origin 只允許 `https://m9wmtcb782-arch.github.io`、`http://localhost[:port]`、`http://127.0.0.1[:port]`，其他或缺少 Origin 回 403。
- 每個 IP 10 分鐘最多 6 次連線，超過回 429。單通最長 300 秒，時間到送出 `call_time_limit` 並正常關閉。
- 上游 429／額度不足／失敗：先送 `{ "type": "quota_exceeded", "paid_fallback": false }` 再關閉。未設定金鑰：送 `relay_unavailable`。絕不改用付費服務。
- 前端送 `{type:"audio", data, mimeType:"audio/pcm;rate=16000"}` 與 `{type:"text", text}`；後端轉送 `serverContent`（24kHz 音訊與轉寫）。

## 環境變數（只列名稱）

- `LINE_CHANNEL_SECRET`
- `LINE_CHANNEL_ACCESS_TOKEN`
- `RELAY_POLL_SECRET`（相容 `LINE_RELAY_SECRET`、`RELAY_SECRET`）
- `SUPABASE_URL`
- `SUPABASE_SERVICE_ROLE_KEY`
- `FOUNDER_OWNER_USER_ID`
- `GEMINI_API_KEY`
- `GEMINI_API_KEY_LINE`
- 電話秘書建檔路由另沿用 `darkstar-phone-line-notify` 的驗證變數（見該函式）。
- 暗星寄信 runner（不在本函式內）：`DARKSTAR_SMTP_PASS`、`DARKSTAR_RUNNER_TOKEN`、`DARKSTAR_INTAKE_ENDPOINT`、`ALLOW_LIVE_SEND`。

## NOT VERIFIED

- 本函式新版本尚未部署。
- 真實 LINE Reply API 回覆未實測。
- 真實 Supabase 寫入未實測。
- `/voice-ws` 與真實 Gemini Live 的連線未實測。
- 真實 Gmail SMTP 寄送未執行。

paid_fallback: false。
