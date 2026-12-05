# 付費 API：僅限開發者

**狀態：** 程式與測試已加入；未部署、未設定 secrets、未改正式資料庫。

## 規則（`supabase/functions/_shared/paid_api_access.ts`）

1. 全域開關 `AIVAULT_PAID_API_ENABLED` 必須是 `1` 或 `true`。**未設定＝全部關閉**，任何人（含開發者）都 403 `PAID_API_DISABLED`。
2. 呼叫者只有兩種：
   - 開發者：Supabase Auth 驗證過的 token，且 user id 在 `AIVAULT_DEVELOPER_USER_IDS`（伺服器端名單）。名單空＝沒人可進。不看 `user_metadata`／`app_metadata`／前端宣告。
   - 內部 agent：PR #123 的 `X-AIVAULT-Agent-Id` + `X-AIVAULT-Agent-Key`（可個別撤銷）。
3. 匿名與一般登入使用者：403 `PAID_API_FORBIDDEN`。
4. 每位呼叫者每日上限 `AIVAULT_PAID_API_DAILY_CAP`（預設 50，超過 429）。這是每個 Edge Function 實例的記憶體計數，只是盡力而為，**不能取代 provider 後台的花費上限**。

沒有 HTTP 請求可檢查的內部呼叫點（排程、背景迴圈：ebook-ingest 的 floor／yinxu／watch／city、crossbase）只檢查全域開關，關閉時丟 `PAID_API_DISABLED`、不呼叫 provider。

原有的 `PAID_API_ALLOW`／`PAID_API_KILL`（paid_gate.ts）照舊，是第二層。

## 已套用的入口

| 入口 | Provider | 閘門 |
|---|---|---|
| `ai-gateway`（所有 POST 動作；health／自我診斷／修復狀態除外） | Gemini、Groq、Grok、Magic Hour | `paidApiGate` |
| `aivault-tts` | Gemini TTS、Google／OpenAI／ElevenLabs TTS | `paidApiGate`（403 並附瀏覽器語音 fallback） |
| `fish-tts` | Fish Audio | `paidApiGate` |
| `dawn-light-video`、`dawn-light-photo-video` | Magic Hour | `paidApiGate` |
| `technical-dark-star` 的 `/image/generate`、`/learning/reuse` | 經 ai-gateway | `paidApiGate` |
| `aivault-weather` 的 `/config` | Google Map Tiles 金鑰 | `paidApiGate`（見下方影響） |
| `dark-star-ebook-ingest`（floor／yinxu／watch／city）、`technical-dark-star/crossbase` | Gemini、Groq | `assertPaidApiEnabled`（只看全域開關） |

經 ai-gateway 轉發的函式（`dawn-light-image`、`dawn-light-vision`、`dark-star-reading-*`、`mp4-to-knowledge`、`dark-star-photo-solve`、PR #121 的 Commentary 模型呼叫）由 ai-gateway 這道閘門決定；它們轉發呼叫者自己的 `Authorization`，所以只有開發者的 token 會通過。

## 預設關閉的影響

- 全站的 LLM 對話、TTS、影像／影片、小說／書評排程（GitHub Actions 的 agent-floor／learn／research／watch／degree 等）在開關打開前都會失敗或略過。這是刻意的。
- Gemini 與 Groq 原本被視為「免費額度」，但程式無法確認專案是否已開啟計費，所以一併納入。
- `aivault-weather/config`：目前的 3D 地圖頁（`aivault-taipei-google.js`）不帶 token，所以這個閘門會讓 3D 地圖載不到金鑰（改 2D 或前端帶開發者 token 前都是如此）。

## 內部 agent 呼叫 ai-gateway

agent 的伺服器端要設 `AIVAULT_AGENT_ID`／`AIVAULT_AGENT_KEY`（`technical-dark-star` 已在 `call()` 自動帶上），並在 Edge Function secrets 設 `AIVAULT_INTERNAL_AGENT_KEYS_SHA256`、`AIVAULT_AGENT_OWNER_USER_ID`（PR #123）。原本的 `x-aivault-internal` 共用密碼**不再**能通過付費閘門。

## 這次發現的既有風險

- `ai-gateway` 的 `checkInternalAuth()` 在沒設 `AI_GATEWAY_INTERNAL_SECRET`／`GATEWAY_INTERNAL_SECRET` 時直接放行任何人。現在就算沒設密碼，付費閘門也會擋下。
- `technical-dark-star` 在 `verify_jwt=false` 下匿名可達，並會自己帶上內部密碼去呼叫 ai-gateway。
- `GOOGLE_MAP_TILES_KEY` 靠 `Origin` 標頭判斷是否發給對方，但 `Origin` 可偽造。
