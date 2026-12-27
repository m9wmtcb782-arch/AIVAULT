# AIVAULT 電話秘書 — LINE `@799exfwh` 新留言推播後端（階段 1B・$0）

> 狀態：**尚未部署（NOT VERIFIED）**。本資料夾只提供程式碼與設定說明，沒有部署任何 Edge Function，也沒有實際送出任何 LINE 推播。

## 功能
- `POST /`（或掛載後的子路由）：接收管理中心送來的「白名單」留言摘要，推播到本人 LINE。
- `POST /webhook`：LINE `@799exfwh` Webhook，驗證 `X-Line-Signature`（HMAC-SHA256），協助取得 `LINE_OWNER_USER_ID`（只回傳遮罩值）。
- `GET|POST /status`：查看本月推播計數與設定狀態（不含任何密鑰）。
- `paid_fallback: false`：只使用 LINE Messaging API 官方免費推播額度，任何情況都不切換付費方案。

## 檔案
| 檔案 | 說明 |
|---|---|
| `handler.mjs` | 核心處理器 `handleLineNotifyRequest(req, env, deps)`，零依賴 ESM，Node 與 Deno 皆可執行；`deps.fetchImpl`、`deps.counter`、`deps.now` 可注入以利離線測試。 |
| `index.ts` | 獨立部署進入點：`Deno.serve((req) => handleLineNotifyRequest(req, Deno.env.toObject()))`。 |
| `README.md` | 本說明。 |

## 需要的環境變數（只放在後端 Secrets，絕不寫進程式碼或前端）
| 變數 | 必要 | 說明 |
|---|---|---|
| `LINE_CHANNEL_ACCESS_TOKEN` | 是 | `@799exfwh` 的 Channel access token，只用在後端呼叫 LINE Push API。 |
| `LINE_CHANNEL_SECRET` | 是（Webhook） | 驗證 `X-Line-Signature`。 |
| `LINE_OWNER_USER_ID` | 是 | 接收推播的本人 LINE userId。 |
| `PHONE_SECRETARY_SHARED_SECRET` | 是（除非掛載端注入 `deps.verifyJwt`） | 推播與 `/status` 請求必須帶相符的 `X-Phone-Secretary-Secret`（常數時間比對）。**未設定且未注入 `deps.verifyJwt` 時一律拒絕（HTTP 503 `AUTH_NOT_CONFIGURED`）**；錯誤或缺漏回 401。 |
| `PHONE_SECRETARY_MONTHLY_CAP` | 否 | 可調低每月上限；最高仍以 180 為上限。 |

## 驗證規則（fail-closed）
- 推播請求與 `/status`：只接受 `X-Phone-Secretary-Secret` 與 `PHONE_SECRETARY_SHARED_SECRET` 相符（常數時間比對），或 `Authorization: Bearer <token>` 經由掛載端明確注入的 `deps.verifyJwt(token)` 驗證並回傳 `true`。
- 不會因為 Bearer token 格式「看起來像 JWT」就放行。
- 若未設定 `PHONE_SECRETARY_SHARED_SECRET` 且沒有注入 `deps.verifyJwt`，回 HTTP 503 `{ ok:false, code:"AUTH_NOT_CONFIGURED", message:"未設定 PHONE_SECRETARY_SHARED_SECRET，已拒絕推播以保護免費額度", paid_fallback:false }`。
- 獨立部署的 `index.ts` 沒有注入 `deps.verifyJwt`，因此必須設定 `PHONE_SECRETARY_SHARED_SECRET`。
- `/webhook` 只以 `LINE_CHANNEL_SECRET` 驗證 HMAC-SHA256 `X-Line-Signature`；未設定 `LINE_CHANNEL_SECRET` 回 503，簽章缺少或錯誤回 401。

## 免費額度保護（180 則／月）
- LINE 免費方案每月 200 則，本後端預設上限 **180 則／月**（以台北時間 `YYYY-MM` 計算）。
- 當本月已推播數 ≥ 上限時，回 HTTP 429：`{ ok:false, blocked:true, code:"FREE_QUOTA_GUARD_TRIGGERED", message:"免費推播額度保護已觸發", paid_fallback:false }`，不會送出。
- 預設只推播 `category === "urgent"` 或 `needsImmediateCallback === true` 的留言，或本人明確按下「測試推播」（`testPush: true`）；其他留言回 `NON_URGENT_QUOTA_SAVED`，不呼叫 LINE、不消耗額度。
- 單則文字上限 `MAX_TEXT_LENGTH = 1000` 字。
- ⚠️ 預設計數器是**記憶體內**計數：Edge Function 重新啟動（cold start）後會歸零，且多個實例不共用。正式使用前建議注入持久化計數器（例如既有資料表），此部分 **NOT VERIFIED**。

## 前端請求格式（白名單欄位）
只接受：`callerName`, `contactInfo`, `taipeiTimestamp`, `durationSeconds`, `category`, `categoryLabelZh`, `needsImmediateCallback`, `summary`, `darkstarAssessment`, `managementUrl`, `isDemo`, `testPush`。其他欄位會被移除；內容含疑似密鑰（API key、token、`Bearer `、私鑰等）一律拒絕。
前端**絕不**保存或傳送 LINE Channel Access Token / Channel Secret。

## `/webhook` 綁定流程（取得 `LINE_OWNER_USER_ID`）
1. 部署後端後，在 LINE Developers Console 將 `@799exfwh` 的 Webhook URL 設為後端網址 + `/webhook`，並開啟「Use webhook」。
2. 用本人 LINE 加入 `@799exfwh` 好友並傳送任一訊息。
3. 後端驗證簽章後回傳 `ownerUserIdMasked`（遮罩值）。完整 userId 請從 LINE Developers Console 或後端平台的事件紀錄確認，設定為 `LINE_OWNER_USER_ID`。
4. 再次傳訊，若 `ownerMatched: true` 表示綁定正確。

## 部署方式與 Base 1 的 100 個 Edge Function 上限
Base 1 Supabase 目前有 **100 個 Edge Function 上限**，且開創者規則偏好「更新或掛載到既有 Edge Function」或部署到免費 Deno runtime，而不是新增 Function 佔用名額。

**方式 A：掛載到既有 Edge Function 子路由（建議）**
```ts
import { handleLineNotifyRequest } from "../darkstar-phone-line-notify/handler.mjs";
// 在既有 Edge Function 的 Deno.serve 內：
// const url = new URL(req.url);
// if (url.pathname.includes("/phone-line-notify")) {
//   return handleLineNotifyRequest(req, Deno.env.toObject());
// }
```
處理器依路徑結尾判斷 `/webhook`、`/status`，其餘 POST 視為推播請求，因此掛在任何前綴下都能運作，不需改寫程式。

**方式 B：免費 Deno runtime（例如 Deno Deploy）**
直接以 `index.ts` 為進入點部署，並在該平台設定上述環境變數。

**方式 C：獨立 Supabase Edge Function（僅在名額允許且經開創者核准時）**
`supabase functions deploy darkstar-phone-line-notify`（Webhook 需允許 LINE 呼叫，部署參數須另行確認）。

任何部署都需要開創者事先核准；本 PR 不部署。

## 驗證狀態
| 項目 | 狀態 |
|---|---|
| 白名單過濾、長度上限、密鑰拒絕（離線單元測試） | CONFIRMED |
| 共用密鑰驗證 401 / 通過（離線單元測試） | CONFIRMED |
| `X-Line-Signature` HMAC-SHA256 驗證（離線單元測試） | CONFIRMED |
| 每月 180 則保護、第 181 則 429、非緊急略過（離線單元測試） | CONFIRMED |
| LINE Push 請求組裝（mock fetch，離線） | CONFIRMED |
| `deno check` 通過 | CONFIRMED |
| 實際部署 Edge Function / 子路由掛載 | NOT VERIFIED |
| 真實 LINE `@799exfwh` 推播送達 | NOT VERIFIED |
| 真實 LINE Webhook 呼叫 | NOT VERIFIED |
| 持久化每月計數 | NOT VERIFIED |

## ✉️ 信箱衛士 LINE 綁定與寄送（TASK-MAIL-SHIELD-LINE-01）

狀態：後端尚未部署，真實 LINE Push / Reply 呼叫皆為 **NOT VERIFIED**。`paid_fallback: false`。

### `POST /send-line-user`
- 驗證方式與電話秘書推播相同（fail-closed）：`X-Phone-Secretary-Secret` 以固定時間比對，或由注入的 `deps.verifyJwt(token)` 明確回傳 `true`。未設定 `PHONE_SECRETARY_SHARED_SECRET` 且無驗證器時回 HTTP 503 `AUTH_NOT_CONFIGURED`；驗證失敗回 HTTP 401。
- 請求內容：`{ "lineUserId": "U…（32 個十六進位字元）", "message": "…", "manualConfirmed": true }`（`message` 也可用 `text`）。
- `manualConfirmed` 必須為 `true`，否則 HTTP 400 `MANUAL_CONFIRMATION_REQUIRED`；`lineUserId` 格式錯誤、訊息空白或超過 1000 字、內容含疑似密鑰，皆回 HTTP 400。
- 與 AIVAULT 電話秘書共用同一個每月免費推播計數（台北時間 `YYYY-MM`），安全上限 180 則/月。達到上限時回 HTTP 429 `FREE_QUOTA_GUARD_TRIGGERED`，不呼叫 LINE API，也不切換任何付費方案。
- 成功時以 `LINE_CHANNEL_ACCESS_TOKEN` 呼叫 LINE Push API，收件人為 `lineUserId`；回應只顯示遮罩後的收件人，不回傳任何 Token。

### `/webhook`：`綁定` / `我的ID` 免費回覆
- 維持原本的 HMAC-SHA256 `X-Line-Signature` 驗證與既有回應欄位。
- 當使用者傳給 `@799exfwh` 的文字（去除前後空白）為「綁定」或「我的ID」（ID 不分大小寫），後端以免費 Reply API（`https://api.line.me/v2/bot/message/reply`）回覆該使用者的 LINE userId 與綁定說明。
- Reply API 不計入每月 180 則推播額度。
- 回應新增 `replyActions` 摘要（只含遮罩 userId 與狀態），不包含 Token 或 Secret。

## ☁️ 跨裝置雲端建檔與暗星回信 runner（TASK-PHONE-SEC-CLOUD-SYNC-01）

狀態：資料表、雲端建檔 Endpoint 與真實 SMTP 寄送皆 **NOT VERIFIED**（未部署、未執行 SQL、未寄信）。`paid_fallback: false`。
這些路由模組化掛載在既有 `darkstar-phone-line-notify`（`intake-handler.mjs`），沒有新增 Edge Function 目錄。

### `POST /intake`（來電頁選用同步）
- 隱藏防機器人欄位 `website` / `hpField` 非空 → HTTP 400 `HONEYPOT_TRIGGERED`。
- 以 `x-forwarded-for` / `cf-connecting-ip` 計算來源，預設每個來源 10 次 / 10 分鐘，超過 → HTTP 429 `RATE_LIMITED`。
- 只接受白名單欄位並限制長度；`callerEmail` 有填時須為有效信箱；含疑似密鑰或密碼 → HTTP 400 `SECRET_CONTENT_REJECTED`。
- 透過注入的 `deps.intakeRepo.createIntake(record)` 寫入。未注入時 → HTTP 503 `STORAGE_NOT_CONFIGURED`（NOT VERIFIED），不會假裝已儲存。

### `GET /intake/pending` 與 `POST /intake/:id/mark-replied`（runner 專用）
- 以 `X-Darkstar-Runner-Token` 與環境變數 `DARKSTAR_RUNNER_TOKEN` 做固定時間比對。未設定環境變數 → HTTP 503 `RUNNER_AUTH_NOT_CONFIGURED`；缺少或錯誤 → HTTP 401 `UNAUTHORIZED`。
- `mark-replied` 只接受 `draft_ready`、`sent_confirmed`、`needs_founder_review`；`needs_founder_review` 必須附 `escalationReason`。

### 環境變數
- `DARKSTAR_RUNNER_TOKEN`：runner 讀取與標記用的權杖，只放在後端與 runner 環境變數。
- `ALLOW_LIVE_SEND`：只有值為 `true` 且開創者明確授權時，runner 才可能真實寄信。

### 開創者核准清單（啟用前逐項確認）
1. 審閱並核准 `modules/darkstar-phone-secretary/sql/001_phone_secretary_intake_draft.sql`，再由開創者手動執行。
2. 決定後端如何連接資料庫（注入 `deps.intakeRepo`，service_role 只放後端環境變數，並固定寫入開創者的 owner_user_id）。
3. 設定 `DARKSTAR_RUNNER_TOKEN`，部署既有 `darkstar-phone-line-notify`。
4. 在管理中心填入雲端 Endpoint，實測跨裝置同步。
5. 先以 `node modules/darkstar-phone-secretary/runner/darkstar-intake-mailer.mjs --dry-run` 檢查預覽與升級判斷。
6. 確認 `lingyihao7@gmail.com` 的寄信方式與授權後，才考慮開啟真實寄送。
