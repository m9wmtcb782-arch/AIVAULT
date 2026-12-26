# 暗星信箱衛士（Dark Star Mail Shield）

本機優先的郵件防護與寫信輔助模組。可直接透過本機靜態伺服器開啟 [mail-shield-page.html](./mail-shield-page.html)。信件分類、通訊錄、草稿與郵件檔產生皆在本機執行；只有啟用免費 AI、Gemini Live 或 IMAP 掃描時，才會連線至對應的外部服務。

## 1. 模組清單與職責

| 檔案 | 職責 | 執行層 |
| --- | --- | --- |
| [classifier-engine.mjs](./classifier-engine.mjs) | 規則分類與台灣官方白名單，以及回覆、寄信前的確認檢查；另提供可選的免費 AI 摘要。 | 本機 CPU 規則；可選外部免費 API |
| [semantic-analyzer.mjs](./semantic-analyzer.mjs) | 使用 Groq 或 Gemini 免費 AI 進行語意研判，偵測提示詞注入，並合併規則與 AI 結果；沒有金鑰或額度不足時回到本機規則。 | 外部免費 API + 本機 CPU 規則 |
| [imap-shield-bridge.mjs](./imap-shield-bridge.mjs) | IMAP 掃描橋接：正規化郵件、解析驗證結果、去重、脫敏寄件者識別。本身不連線 IMAP 伺服器。 | 本機 CPU 規則（Node.js）；可搭配外部免費 API 語意研判 |
| [shield-scan-cli.mjs](./shield-scan-cli.mjs) | 唯讀 IMAP 掃信 CLI，透過 TLS 讀取信箱並產生掃描報告。 | 本機 CPU 規則（Node.js）+ 外部 IMAP 伺服器 |
| [report-loader.mjs](./report-loader.mjs) | 驗證並載入掃描報告，套用使用者回饋，備份與還原個人信任名單。 | 本機 CPU 規則 + 瀏覽器原生儲存 |
| [weekly-digest.mjs](./weekly-digest.mjs) | 產生暗星防詐週報，並以台北時間統一格式化日期與時間。 | 本機 CPU 規則 |
| [intercept-export.mjs](./intercept-export.mjs) | 篩選攔截郵件，匯出供台灣 165 防詐舉報參考的脫敏 CSV。 | 本機 CPU 規則 |
| [contacts-store.mjs](./contacts-store.mjs) | 個人通訊錄；匯入 iPhone vCard（`.vcf`），匯出與匯入 JSON 備份。 | 本機 CPU 規則 + 瀏覽器原生儲存 |
| [gemini-live-compose-adapter.mjs](./gemini-live-compose-adapter.mjs) | Gemini Live 即時語音討論寫信介面，透過 WebSocket 連線；金鑰僅在執行時提供。 | 外部免費 API + 瀏覽器原生音訊 |
| [voice-compose-controller.mjs](./voice-compose-controller.mjs) | 多輪討論寫信狀態機、定案與解鎖，以及合計 25 MB 的附件安全管理；提供瀏覽器語音辨識與朗讀。 | 本機 CPU 規則 + 瀏覽器原生語音 |
| [draft-handoff.mjs](./draft-handoff.mjs) | 草稿拍板定案後產生 `mailto:` 連結或含附件的 RFC 5322 `.eml` 郵件檔；本身不寄信。 | 本機 CPU 規則 |
| [draft-history-store.mjs](./draft-history-store.mjs) | 每位使用者最多 50 筆的歷史草稿與定案紀錄；附件只保存檔名、大小等資訊。 | 本機 CPU 規則 + 瀏覽器原生儲存 |
| [templates-signature-store.mjs](./templates-signature-store.mjs) | 個人簽名檔、四種台灣常用書信範本與自訂範本。 | 本機 CPU 規則 + 瀏覽器原生儲存 |
| [tone-helper.mjs](./tone-helper.mjs) | 一鍵切換正式商務、親切專業、簡短明快三種台灣書信語氣。 | 本機 CPU 規則 |
| [mail-shield-page.html](./mail-shield-page.html) | 支援 iPhone 390px 寬度的 Gmail 風格前端頁面與樣式。 | 瀏覽器原生 |
| [mail-shield-ui.js](./mail-shield-ui.js) | 前端互動：收件匣、通訊錄、語音寫信、範本、歷史草稿與檔案下載。 | 瀏覽器原生 + 本機 CPU 規則；依使用者操作呼叫外部免費 API |

### 資料庫草稿

| 檔案 | 職責 | 執行層 |
| --- | --- | --- |
| [migrations/20261226_mail_shield_rls_draft.sql](./migrations/20261226_mail_shield_rls_draft.sql) | Supabase 多使用者資料隔離（RLS）草稿，僅供審閱，請勿直接套用至正式資料庫。 | 資料庫草稿，未在本機執行 |
| [migrations/20261226_mail_shield_rls_revert.sql](./migrations/20261226_mail_shield_rls_revert.sql) | 上述資料庫草稿的還原腳本，同樣僅供審閱。 | 資料庫草稿，未在本機執行 |

### 自動化測試

以下測試皆以 Node.js 在本機 CPU 執行；涉及外部服務的測試使用模擬資料或模擬連線。

| 檔案 | 測試範圍 |
| --- | --- |
| [tests/mail-shield.test.mjs](./tests/mail-shield.test.mjs) | 分類、郵件自動化、前端與整體安全檢查 |
| [tests/semantic-analyzer.test.mjs](./tests/semantic-analyzer.test.mjs) | 語意研判、提示詞注入與免費額度降級 |
| [tests/tw-benchmark-suite.test.mjs](./tests/tw-benchmark-suite.test.mjs) | 30 封台灣情境郵件的離線分類基準 |
| [tests/imap-shield-bridge.test.mjs](./tests/imap-shield-bridge.test.mjs) | IMAP 橋接與寄件者識別 |
| [tests/shield-scan-cli.test.mjs](./tests/shield-scan-cli.test.mjs) | 唯讀 IMAP 掃描 CLI |
| [tests/report-loader.test.mjs](./tests/report-loader.test.mjs) | 報告載入與信任名單備份 |
| [tests/weekly-digest.test.mjs](./tests/weekly-digest.test.mjs) | 防詐週報與台北時間 |
| [tests/intercept-export.test.mjs](./tests/intercept-export.test.mjs) | 攔截郵件 CSV 匯出 |
| [tests/contacts-store.test.mjs](./tests/contacts-store.test.mjs) | 通訊錄、vCard 與 JSON 匯入匯出 |
| [tests/voice-compose.test.mjs](./tests/voice-compose.test.mjs) | 多輪寫信與附件安全 |
| [tests/gemini-live-compose-adapter.test.mjs](./tests/gemini-live-compose-adapter.test.mjs) | Gemini Live 介面（模擬連線） |
| [tests/draft-handoff.test.mjs](./tests/draft-handoff.test.mjs) | `mailto:` 與 `.eml` 交付 |
| [tests/draft-history-store.test.mjs](./tests/draft-history-store.test.mjs) | 歷史草稿與使用者隔離 |
| [tests/templates-signature-store.test.mjs](./tests/templates-signature-store.test.mjs) | 範本與簽名檔 |
| [tests/tone-helper.test.mjs](./tests/tone-helper.test.mjs) | 語氣切換 |
| [tests/mail-shield-security-audit.test.mjs](./tests/mail-shield-security-audit.test.mjs) | 資安守門員：掃描不安全的 DOM 操作、外部 CDN、硬編碼密鑰，並檢查模組載入與本機參照 |

本文件 [README.md](./README.md) 僅為說明文件，不執行程式。

## 2. 安全與零花費保證

- **零花費：** 維持 `paid_fallback: false`（$0）。缺少金鑰、遇到 HTTP 429 或免費額度不足時，會明確回報狀態或降級為本機規則，不會在未告知的情況下切換至付費 API。
- **唯讀收信：** IMAP 使用 `EXAMINE INBOX` 與 `BODY.PEEK[]`，不執行 `STORE`、不設定 `\Seen`，也不執行 `DELETE` 或 `MOVE`。
- **防提示詞注入：** 郵件內容一律視為不可信資料；偵測到可疑指令時會標記，AI 研判結果不能降低本機規則已攔截或判定為高風險郵件的風險。
- **安全匯出與交付：** CSV 匯出會中和可能觸發試算表公式的內容；`mailto:` 與 `.eml` 會拒絕收件者、主旨及附件檔名中的 CRLF 標頭注入，且只有已定案並鎖定的草稿才能交付。
- **附件限制：** 拒絕執行檔、指令碼、含巨集文件等危險副檔名（包含雙重副檔名），所有附件合計上限為 25 MB。
- **前端與密鑰：** 不使用外部 CDN，不使用 `innerHTML`、`outerHTML`、`insertAdjacentHTML` 或 `eval`，程式中不硬編碼密鑰。通訊錄、草稿等本機資料會拒絕儲存疑似密鑰。
- **帳號隔離：** 通訊錄、報告、歷史草稿、範本與簽名檔皆依 `userId` 分開儲存於瀏覽器。

## 3. 本機驗證與狀態

在儲存庫根目錄執行：

```sh
node --test modules/darkstar-mail-shield/tests/*.test.mjs
```

```sh
deno check modules/darkstar-mail-shield/*.mjs modules/darkstar-mail-shield/mail-shield-ui.js modules/darkstar-mail-shield/tests/*.test.mjs
```

| 項目 | 狀態 | 說明 |
| --- | --- | --- |
| 離線單元測試 | CONFIRMED | 186/186 通過。 |
| 台灣情境郵件基準 | CONFIRMED | 離線 30 封郵件分類正確率 100%（30/30）；不代表所有真實郵件的正確率。 |
| Deno 檢查 | CONFIRMED | 上述 `deno check` 指令通過。 |
| 本機 Chrome 390px | CONFIRMED | 以本機 Chrome 模擬 390px 手機寬度，驗證主要寫信、通訊錄與交付流程；無水平溢出。 |
| 實體 iPhone Safari | REQUIRES TEST / NOT VERIFIED | 尚未在實體 iPhone 上驗證。 |
| 真實 Gmail／Outlook IMAP | REQUIRES TEST / NOT VERIFIED | 尚未以真實信箱進行連線掃描。 |
| 真實 Groq／Gemini 免費 API | REQUIRES TEST / NOT VERIFIED | 尚未呼叫真實免費 API 驗證。 |
| 真實 Gemini Live WebSocket | REQUIRES TEST / NOT VERIFIED | 目前僅以模擬連線測試。 |
| 真實 SMTP 寄信 | REQUIRES TEST / NOT VERIFIED | 本模組只產生 `mailto:` 或 `.eml`，由使用者在郵件 App 中寄出；未驗證真實寄信。 |
