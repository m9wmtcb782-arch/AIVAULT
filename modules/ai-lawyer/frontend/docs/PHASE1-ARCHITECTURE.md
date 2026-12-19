# AIVAULT AI LAWYER — Bot 04（真人數位人及前端工程）第一階段架構文件

- 分支：`feat/ai-lawyer-bot04-frontend`（自 `origin/main` @ `5b998b9befaaa9cc97fa3d5458341fe16b6417cd` 建立）
- 範圍：只新增 `ai-lawyer.html` 與 `modules/ai-lawyer/frontend/**`，不修改任何既有頁面、暗星／曙光／天衡／協作池功能、`.github/workflows`。
- 狀態標記只用：CONFIRMED／NOT VERIFIED／REQUIRES TEST／BLOCKED。

---

## 1. Repo 盤點（唯讀）

盤點基準：`m9wmtcb782-arch/AIVAULT` 的 `origin/main`（2026-12-14 14:15 台北時間，`5b998b9b`）。

| 檢查項目 | 結果 | 狀態 |
|---|---|---|
| `main` 是否已有 `ai-lawyer.html`、`modules/ai-lawyer/` | 無 | CONFIRMED |
| `main` 是否已有 `/api/legal/*` 前端或後端路由 | 無（`modules/tianheng-blind-sim/data/legal/` 只是天衡法規資料，與 AI Lawyer 無關） | CONFIRMED |
| 遠端是否已有 `feat/ai-lawyer-*` 分支 | `git ls-remote` 無任何 `feat/ai-lawyer*` 分支（盤點當下） | CONFIRMED |
| 後端 `/api/legal/*` 請求／回應格式 | 尚未由後端 Bot 發布 | NOT VERIFIED |

### 1.1 既有數位人／語音／視訊／前端元件

| 類別 | 既有檔案 | 內容 | Bot 04 處理方式 |
|---|---|---|---|
| 數位人（2D/影片） | `digital-human-real/`（99 檔：曙光照片、眨眼、嘴型、引導影片、`zh-viseme.js`） | 曙光真人數位人素材 | **不使用其人物素材**（屬於曙光形象）；其中 `zh-viseme.js` 為離線中文字→嘴型對照表，AI Lawyer 以動態 `<script>` **唯讀載入**（全域 `DHZhViseme.charVis`），載入失敗時自動改用內建啟發式對照 |
| 數位人（男性影片） | `digital-human-male/`（156 檔） | 男性角色影片／嘴型素材 | 不使用（角色身分與風格不同，且為預錄影片） |
| 數位人頁 | `aivault-digital-human.html`、`aivault-dark-star-digital-human.html`、`digital-human/index.html`、`digital-human-real/digital-human-real.html` | 既有數位人頁面 | 不修改；僅參考其「數位人只是身體、大腦在後端」設計原則 |
| 數位人 Canvas 身體 | `js/aivault-dark-star-avatar.js`、`technical-dark-star-emotion-avatar-v2.js` | Canvas 嘴型／表情、關鍵字情緒 | 不修改、不直接引用（避免耦合暗星）；AI Lawyer 參考其「關鍵字→表情」作法，在自己的模組重新實作 |
| 3D 引擎 | `vendor/three/three.module.js` + `vendor/three/examples/jsm/loaders/GLTFLoader.js`（three.js，MIT） | 本機 vendored Three.js | **唯讀沿用**：當律師角色設定 `asset.modelUrl`（GLB/VRM）時，引擎動態 import 這兩個檔案 |
| 3D 頭像模型 | `assets/dark-star/technical-dark-star-avatar.glb`（含 65 個頭部 morph target，如 `h_expressions.MouthOpen_h`、`LeyeClose_h`） | 暗星頭像 | **不使用**（暗星資產）；只把其 morph 命名整理成 `MORPH_PRESETS.aivaultHeadRig` 作為格式參考 |
| 3D 人物 | `assets/models/tpe-sat/people/*.glb`、`assets/town/kenney/mini/*.glb`（CC0 Kenney 低多邊形） | 地圖用小人 | 不適用（非真人臉、無臉部 morph） |
| 即時語音（暗星） | `technical-dark-star-live-session.js`、`js/aivault-dark-star-live-client.js`、`technical-dark-star-realtime-voice-v2.js`、`dark-star-live-voice.html` | WebSocket 連 Gemini Live 類即時語音，含 `interrupted`／barge-in | **不修改、不共用連線**；參考其 barge-in 概念（門檻＋立即停止播放）在 AI Lawyer 重新實作 |
| 即時語音（曙光） | `dawn-light-live-voice.js`、`dawn-light-live-voice-config.js` | 曙光即時語音 | 不修改 |
| 語音輸入 | `dark-star-live-speech-to-text.js`、`dawn-light-speech-to-text.js`、`my-voice-speech-to-text.js` | `webkitSpeechRecognition`，`zh-TW`，continuous + interim | 不修改；AI Lawyer 採相同瀏覽器 API，另加 MediaRecorder 備援 |
| 視訊 | `darkstar-live-av-test.html`、`technical-dark-star-live-video-test.html`、`dawn-light-photo-video.html` | 既有即時視訊／影像 | 不修改 |
| 語音合成 | `supabase/functions/aivault-tts/`、`fish-tts/`、`services/aivault-voice/`（自架 Qwen3-TTS，README 註明尚未上線） | 伺服器 TTS | 不呼叫（避免牽動既有服務與費用判斷）；AI Lawyer 預設 `speechSynthesis`，並可播放 `/api/legal/voice-session` 回傳的音訊 |
| OCR / PDF | `ebook-photo-questions.js`（Tesseract.js v5 CDN）、`ebook/aivault-ebook-lib.js`、`aivault-guide.html`（PDF.js 3.11.174 CDN）、`dark-star-reading-report.html`（PDF.js 4.10.38） | 既有瀏覽器端 OCR／PDF | 不修改；AI Lawyer 採相同免費開源函式庫，延遲載入 |
| 後端 session | `supabase/functions/aivault-digital-human-session/index.ts` | 暗星數位人 session 設定 | 不修改、不呼叫 |

### 1.2 需新建（皆位於 `modules/ai-lawyer/frontend/`）

律師角色註冊表、數位人引擎（WebGL 程式化半身像＋Canvas 2D 備援＋Three.js GLB/VRM 轉接）、語音工作階段狀態機（STT/TTS/VAD 插話）、文件相機與 OCR 管線、機密告知閘門、裝置相容性偵測、`/api/legal/*` 前端 client、獨立入口頁 `ai-lawyer.html`。

---

## 2. 免費開源技術選型

| 功能 | 選用技術 | 授權／費用 | 備援 |
|---|---|---|---|
| 3D 渲染 | 內建零依賴 WebGL1 著色器程式化半身像（預設，離線可用） | 自有程式碼 | 2D Canvas 動態肖像 |
| 3D 真人模型（未來） | Three.js（repo 內 `vendor/three`，MIT）載入 GLB；VRM 需另加 `@pixiv/three-vrm`（MIT） | 免費 | 無模型時使用程式化半身像 |
| 嘴型同步 | AnalyserNode 音量＋頻譜形狀；文字→viseme 時間軸；`speechSynthesis` boundary 事件校正 | 瀏覽器內建 | 時間軸估算 |
| 眨眼／眼神／頭部 | 隨機眨眼（含偶發雙眨）、微跳視、指標追蹤、待機擺動、聆聽歪頭 | 自有程式碼 | `prefers-reduced-motion` 降低幅度 |
| STT | `SpeechRecognition` / `webkitSpeechRecognition`（`zh-TW`） | 瀏覽器內建（注意：Chrome 的 Web Speech 辨識由瀏覽器廠商雲端處理，非 AIVAULT 付費服務） | MediaRecorder 分段 → `/api/legal/voice-session`（需後端 STT）；再不行改文字輸入 |
| TTS | `speechSynthesis`；或播放後端回傳音訊（Web Audio decode） | 瀏覽器內建 | 只顯示文字並以時間軸驅動嘴型 |
| 插話中斷 | 麥克風 AnalyserNode VAD（自適應噪音底）＋辨識 `speechstart`／interim → 停止音訊、`speechSynthesis.cancel()`、AbortController 中止回覆請求、通知後端 `interrupt` | 自有程式碼 | 手動「插話中斷」按鈕 |
| 相機 | `getUserMedia` 後鏡頭 `facingMode: { ideal: 'environment' }` ＋ 截圖 | 瀏覽器內建 | `<input type=file accept=image/* capture=environment>` |
| PDF | PDF.js 3.11.174（Apache-2.0，CDN 延遲載入，與既有頁同版本） | 免費 | 逐頁轉圖後 OCR |
| OCR | Tesseract.js 5.1.1（Apache-2.0，WASM，`chi_tra+eng`） | 免費 | 顯示失敗原因，可重新上傳較清晰影像 |

**真人感說明（誠實揭露）**：目前內建的程式化半身像是風格化 3D 渲染（有光照、眨眼、眼神、嘴型），**不是照片級真人**。照片級真人臉需要另行取得授權清楚的寫實 GLB/VRM 頭像（含 ARKit/Oculus viseme），引擎已預留 `three-model` 轉接。狀態：NOT VERIFIED（尚未取得律師寫實模型）。

**CDN 依賴**：PDF.js 與 Tesseract.js 由 jsDelivr 載入，首次 OCR 需下載 WASM 與 `chi_tra`／`eng` 模型；離線或 CDN 無法連線時 OCR 會回報失敗。後續可改為放入 repo 自架。

---

## 3. 裝置相容性矩陣與備援

「預期」為依公開瀏覽器行為整理的推定，並非本專案實測。

| 能力 | iPhone Safari | iPad Safari | Android Chrome | 桌機 Chrome/Edge | 桌機 Safari | 桌機 Firefox | 備援 |
|---|---|---|---|---|---|---|---|
| WebGL2（數位人） | 預期支援（iOS 15+） | 預期支援 | 預期支援 | 支援 | 支援 | 支援 | 無 WebGL → Canvas 2D |
| SpeechRecognition | 版本與情境差異大，可能不穩 | 同左 | 支援 | 支援 | 支援（較新版） | 預設不支援 | MediaRecorder → 後端；文字輸入 |
| MediaRecorder | 預期 `audio/mp4` | 同左 | `audio/webm;opus` | `audio/webm;opus` | `audio/mp4` | `audio/webm`／`ogg` | 執行期以 `isTypeSupported` 選擇 |
| speechSynthesis | 需手勢啟動；語音清單延遲載入；切背景中斷 | 同左 | 支援 | 支援 | 支援 | 支援 | 顯示文字＋時間軸嘴型 |
| Web Audio 自動播放 | 必須在使用者手勢中 `resume()` | 同左 | 需手勢 | 需手勢 | 需手勢 | 需手勢 | 「開始語音諮詢」按鈕內呼叫 `unlockAudio()` |
| getUserMedia（麥克風／相機） | 需 HTTPS＋手勢 | 同左 | 需 HTTPS | 需 HTTPS | 需 HTTPS | 需 HTTPS | 檔案輸入 `capture` |
| Tesseract WASM 記憶體 | 記憶體受限，大圖可能重載分頁 | 較佳 | 視裝置 | 充足 | 充足 | 充足 | 影像縮至最長邊 2200px、PDF 逐頁處理並釋放 canvas、最多 50 頁 |
| HEIC 照片 | Safari 可解碼 | 同左 | 通常不可解碼 | 通常不可解碼 | 可解碼 | 通常不可解碼 | 建議使用者改用 JPEG；OCR 失敗會顯示原因 |

`utils/device-compat.js` 會在頁面上顯示本裝置的執行期偵測結果與建議策略。

---

## 4. `/api/legal/*` 前端對接（暫定格式）

後端格式尚未發布，以下為 Bot 04 **暫定提案**，待後端 Bot 確認後調整：

| 端點 | 方法 | 前端送出 | 前端讀取 |
|---|---|---|---|
| `/api/legal/health` | GET | — | 任意 2xx 視為可連線 |
| `/api/legal/cases`、`/api/legal/cases/{id}` | GET | — | 案件資料 |
| `/api/legal/intake` | POST | `case_id, message, channel, lawyer_id, locale, context, consent` | `case_id, reply/answer` |
| `/api/legal/voice-session` | POST | `action(start/user_text/audio_chunk/interrupt/end), session_id, case_id, lawyer_id, locale, transcript, audio{mime_type,base64}, context, client_ts` | `session_id, case_id, reply/answer/text, audio_base64/audio_url, context, citations` |
| `/api/legal/evidence` | POST | `schema, case_id, consent, documents[{document_id, file{name,size,mime_type,last_modified,sha256}, pages[{page_number,text,source,confidence,citation}]}], citations[]` | `issues[]{title,summary,citations}` |

- 所有請求支援 AbortController（插話中斷、撤回同意、逾時）。
- 不寫死任何金鑰；若需登入驗證，由宿主頁注入 `getAuthHeaders()`，呼叫當下才取得。
- 後端無法連線時，畫面只顯示「無法回應」，**不會產生假回覆**。

---

## 5. 機密告知

- 首次使用麥克風、相機、上傳文件、送出文字或證據前，跳出「錄音、影像與機密案件資料處理告知」，需勾選同意才能繼續。
- 頁首固定顯示「非持牌律師」與「需人工覆核」橫幅，可隨時查看告知或撤回同意；撤回後立即停止麥克風與相機。
- 同意紀錄只存在 `sessionStorage`（分頁工作階段）。

---

## 6. 實機測試計畫（全部 REQUIRES TEST）

| # | 裝置／瀏覽器 | 測試項目 | 預期 | 狀態 |
|---|---|---|---|---|
| T1 | iPhone Safari（實機） | 開啟 `ai-lawyer.html`，數位人顯示、眨眼、眼神、待機擺動 | 以 WebGL 或 Canvas 2D 正常顯示 | REQUIRES TEST |
| T2 | iPhone Safari | 未同意前按「開始語音諮詢」 | 先跳出告知，不同意則不啟用麥克風 | REQUIRES TEST |
| T3 | iPhone Safari | 同意後語音輸入中文、即時字幕 | 逐字顯示 interim 與 final | REQUIRES TEST |
| T4 | iPhone Safari | AI 回覆時插話 | 立即停止播放與嘴型，回到聆聽 | REQUIRES TEST |
| T5 | iPhone Safari | 相機拍攝文件、拍照上傳備援 | 取得影像並 OCR 出繁中文字 | REQUIRES TEST |
| T6 | iPhone Safari | 上傳多頁 PDF（含掃描頁） | 逐頁文字、頁碼引用正確，不重載分頁 | REQUIRES TEST |
| T7 | iPad Safari（直／橫向） | 版面、分割畫面 | 雙欄版面正常 | REQUIRES TEST |
| T8 | 桌機 Chrome／Edge | 語音、插話、OCR、拖曳上傳 | 功能正常 | REQUIRES TEST |
| T9 | 桌機 Safari／Firefox | 語音輸入差異與備援 | 不支援時改用備援 | REQUIRES TEST |
| T10 | Android Chrome | 語音、相機、OCR | 功能正常 | REQUIRES TEST |
| T11 | 任一裝置＋已部署後端 | `/api/legal/voice-session`、`/intake`、`/evidence` 實際串接 | 依後端正式格式往返 | REQUIRES TEST（後端尚未發布） |
| T12 | 任一裝置 | 無 WebGL 時切換 Canvas 2D | 自動備援 | REQUIRES TEST |

---

## 7. 檔案清單

- `ai-lawyer.html`
- `modules/ai-lawyer/frontend/app.js`
- `modules/ai-lawyer/frontend/api/legal-api-client.js`
- `modules/ai-lawyer/frontend/avatar/lawyer-registry.js`
- `modules/ai-lawyer/frontend/avatar/digital-human-engine.js`
- `modules/ai-lawyer/frontend/voice/voice-session-controller.js`
- `modules/ai-lawyer/frontend/document/document-ocr-controller.js`
- `modules/ai-lawyer/frontend/ui/confidentiality-gate.js`
- `modules/ai-lawyer/frontend/utils/device-compat.js`
- `modules/ai-lawyer/frontend/styles/ai-lawyer.css`
- `modules/ai-lawyer/frontend/tests/frontend-phase1.test.mjs`
- `modules/ai-lawyer/frontend/docs/PHASE1-ARCHITECTURE.md`

---

## 8. 第一階段已執行的驗證（施工環境，非實機）

| 項目 | 結果 | 狀態 |
|---|---|---|
| `node --check` 全部 9 個 `.js/.mjs` | 全部通過 | CONFIRMED |
| `node --test modules/ai-lawyer/frontend/tests/frontend-phase1.test.mjs` | 23 項全部通過 | CONFIRMED |
| 無頭 Chromium（桌機 1366×900、手機尺寸 390×844）載入 `ai-lawyer.html` | 無 JS 例外；WebGL 程式化半身像以 60fps 渲染；未同意前按語音會先跳出告知，勾選後才同意；輸入文字時後端不存在，只顯示「無法回應」，沒有假回覆 | CONFIRMED（僅無頭 Chromium） |
| 無頭 Chromium 上傳圖片 | Tesseract.js `chi_tra+eng` 辨識出繁中合約文字（信心約 91%） | CONFIRMED（僅測試樣本） |
| 無頭 Chromium 上傳 PDF | 文字層頁正確抽出繁中；掃描頁自動轉 OCR（信心約 87–92%）；頁碼引用如「mixed.pdf」第 2 頁 | CONFIRMED（僅測試樣本） |
| 送出 `/api/legal/evidence` | 靜態伺服器回 501，畫面顯示錯誤並保留辨識結果 | CONFIRMED（錯誤處理）；真實後端 REQUIRES TEST |
| 已知限制 | 以 reportlab CID 字型且無 ToUnicode 的測試 PDF，文字層抽出為亂碼；一般含 ToUnicode 的 PDF 正常。亂碼偵測尚未實作 | NOT VERIFIED |
| WebKit（Playwright）| 施工環境缺少系統函式庫，無法啟動 | NOT VERIFIED |
| 實機 iPhone／iPad Safari、Android、桌機 Safari/Firefox | 未執行 | REQUIRES TEST |

## 9. Steps 1–3 — 前端契約對齊與防呆（2026-12-19）

### 9.1 唯讀調查結果（僅 `git show` / `git grep`，未合併其他分支）

| 分支 | commit | 與契約相關內容 |
|---|---|---|
| `feat/ai-lawyer-step1-3-contracts`（Bot 01 權威共同契約 v1.0.0） | b1dc0989 | `modules/ai-lawyer/contracts/`：第四章 20 欄、第十章 5 查證狀態、第十三章 5 執行狀態、11 條 `/api/legal/*`、`legal-research` multiplexer、機密欄位清單、錯誤碼 `CONFIDENTIAL_IN_PUBLIC_SEARCH`。**本前端以此為準逐字對齊。** |
| `feature/ai-lawyer-foundation-2026-12-19` | b67c143e | 設計文件；欄位命名不同（`version_id`、`content_hash_sha256`），查證狀態 `VERIFIED/NOT_VERIFIED/...` |
| `feat/ai-lawyer-bot02-data` | 2ff197ce | multiplexer `route` = research / statutes / judgments / sentiment；107 個 Edge Function 上限 |
| `feat/ai-lawyer-bot03-reasoning` | e4336d4d | 6 條 POST 路由；`verification_mode` STRUCTURAL_OFFLINE / FREE_MODEL_LIVE |
| `feat/ai-lawyer-data-contracts` | 651f46f3 | 驗證狀態 VERIFIED / NOT_VERIFIED / REQUIRES_REVIEW / REJECTED |

已部署 `legal-research` v29 原始碼不在 repo 內；multiplexer 請求格式依 Bot 01 / Bot 02 規格，未對真實函式驗證。

### 9.2 20 個來源引用欄位（第四章，逐字依 Bot 01 `legal-version.schema.json`）

record_id, source_id, jurisdiction, document_type, title, citation, source_url, published_at, retrieved_at, effective_from, effective_to, version_label, license_status, verification_status, content_sha256, ingestion_status, verified_at, verified_by, created_at, updated_at。

- 20 個鍵都必須存在；未知值以 null 或 "UNKNOWN" 明確標示，前端不臆造。
- CONFIRMED 必須有 verified_at、verified_by、content_sha256；不符時顯示為 REQUIRES REVIEW。
- content_sha256 為小寫 64 位十六進位或 null。
- 舊名稱僅供顯示映射：source_type→document_type、official_title→title、citation_number→citation、sha256 / content_hash_sha256→content_sha256、official_url→source_url、version_id→version_label。

### 9.3 5 個查證狀態（第十章）

`CONFIRMED`、`NOT VERIFIED`、`REQUIRES REVIEW`、`REJECTED`、`PENDING`。舊詞彙依 Bot 01 `x-legacy-verification-mapping`：VERIFIED、VERIFIED_LOCAL_DATASET → CONFIRMED；NOT_VERIFIED → NOT VERIFIED；REQUIRES_REVIEW、REQUIRES_VERIFIED_CITATION、BLOCKED → REQUIRES REVIEW；pending_data_integration、空值 → PENDING；未知值 → NOT VERIFIED。

### 9.4 5 個模型執行狀態（第十三章）

`MODEL_AVAILABLE`、`MODEL_UNAVAILABLE`、`RULE_ONLY`、`STRUCTURAL_OFFLINE`、`REQUIRES_REVIEW`。
讀取順序：回應 `execution_status`（Bot 01 共同回應）→ `verification_mode`（Bot 03；FREE_MODEL_LIVE → MODEL_AVAILABLE）。未標示或未知 → MODEL_UNAVAILABLE。
頁面初始 STRUCTURAL_OFFLINE。非 MODEL_AVAILABLE 時一律顯示「離線結構流程不等於真實 AI 推理」。

### 9.5 11 條路由與兩種傳輸（Bot 01 `unified-api.schema.json`）

intake, case-analysis, evidence, opponent-analysis, strategy, documents, research, statutes, judgments, sentiment, voice-session。
`health`、`cases` 為 Bot 04 第一階段暫定，不在 11 條內。
- `multiplexer`（預設）：POST `/functions/v1/legal-research?route=<route>`，body 同時帶 `route`（Bot 01：query 或 body 皆可）。`routePlacement` 可改；`?mux=` 可覆寫端點。
- `direct`：`/api/legal/<route>`；頁面 `?transport=direct` 切換。
- health 探測隨傳輸：direct 打 `/api/legal/health`，multiplexer 對 multiplexer 端點 GET。
- 未內嵌 apikey／JWT；需要時由 `getAuthHeaders()` 在呼叫時提供。
- 靜態 GitHub Pages 不提供 `/functions/v1/*`；跨網域需完整 URL 與 CORS。整合為 NOT VERIFIED。

### 9.6 公開搜尋機密防護（Ch. 3.2 / 8.4）

`research`、`statutes`、`judgments`、`sentiment` 與外部搜尋引擎視為公開搜尋。payload 含 Bot 01 `CONFIDENTIAL_CASE_FIELDS`（case_id、party_name、parties、client_name、national_id、id_number、phone、address、email、narrative、case_narrative、interview、transcript、evidence_text、document_text、confidential_facts）或前端機密容器（case、documents、pages、evidence、audio…），或呼叫端標記 confidential，或文字疑似含身分證號／手機／電子郵件／長數字帳號時，送出前阻擋，拋出 `ConfidentialityViolationError`（code `CONFIDENTIAL_IN_PUBLIC_SEARCH`），UI 顯示警告。

### 9.7 證據三層分離

`DISPLAY_IMAGE`（展示影像）→ `OCR_RESULT`（OCR 辨識結果）→ `CONFIRMED_EVIDENCE`（已確認證據）。
只有使用者明確確認才到 CONFIRMED_EVIDENCE，可撤回；不可從 DISPLAY_IMAGE 直接確認。
`buildPackage()` / `submitEvidence()` 只包含 CONFIRMED_EVIDENCE，並附 `evidence_tier`、`evidence_tier_label`、`confirmed_at`。

### 9.8 驗證

`node --test modules/ai-lawyer/frontend/tests/*.test.mjs`：42 項通過（Phase 1 23 + Steps 1–3 19）。無頭 Chromium 本機靜態伺服器：狀態列、三層徽章、確認流程、機密警告、引用欄位顯示正常；後端未部署，evidence 回 HTTP 501。

## 10. Wave 2 — 前端工作台深化（步驟 8、11、12，2026-12-19）

唯讀同步：Bot 03 `six-round-debate.mjs` 每輪欄位為 `input`、`output`、`data_citations`、`revision_reason`、`adverse_facts`，輪名依序為 正方主張、反方攻擊、法院觀點、證據重新檢查、策略修正、最終整合。Bot 01 `reasoning-and-debate.schema.json` 的 DebateRound 用 `citations`，第 3 輪名稱為「法院角度審查」。前端以 `data_citations` 為主，`citations` 作為別名讀取；顯示名稱採 Bot 03／任務指定的「法院觀點」。
5 種文書（起訴狀、答辯狀、存證信函、律師函、和解書）在其他分支沒有找到已提交的列舉；Bot 03 `requested_document_type` 是自由字串，前端送出中文名稱。

- `ui/adversarial-viewer.js`：6 輪手風琴；每輪顯示 input / output / data_citations（可點擊開啟抽屜）/ revision_reason；每輪與總覽各有一個不可收合的不利事實區塊。空狀態、結構範例（標示 STRUCTURAL_OFFLINE）與貼上的 JSON 都可檢視。
- `ui/citation-drawer.js`：20 欄抽屜，顯示版本、半開區間 `[effective_from, effective_to)` 與有效性、SHA-256 複製、https 外部連結（`rel="noopener noreferrer"`）、查證徽章（含 Bot 01 降級規則），支援 Escape 關閉與 390px 版面。
- `ui/case-workbench.js` + `ui/wave2-controller.js`：時間軸（新增、排序、刪除，存於 sessionStorage）、證據清單（三層徽章、SHA-256、頁數、引用、確認／撤回）、5 種文書預覽，並可向 `/api/legal/documents` 取得草稿。匯出 .txt、.md 與列印，內容開頭與結尾都附非持牌律師／需人工覆核聲明、模型執行狀態（非 MODEL_AVAILABLE 時註明離線結構流程不等於真實 AI 推理）與引用查證狀態摘要。
- `utils/media-permission.js`：麥克風與相機的 NotAllowedError、NotFoundError、NotReadableError、OverconstrainedError、SecurityError 等錯誤，對應繁中替代指引（改用文字輸入／拍照上傳）。
- 證據確認改為勾選「我已逐頁核對」的對話框；`confirmEvidence()` 必須傳入 `reviewed: true`。
- 修正：`unlockAudio()` 在無頭 Chromium 中會因 `HTMLMediaElement.play()` 一直不完成而卡住，導致麥克風錯誤永遠不會回報。現在 resume 與 play 最多等待 1.5 秒。
- 測試：`tests/frontend-wave2.test.mjs`；`tests/e2e-chromium.mjs` 在 390x844 與 1280x800 執行，每個動作上限 15 秒，整體上限 420 秒。
