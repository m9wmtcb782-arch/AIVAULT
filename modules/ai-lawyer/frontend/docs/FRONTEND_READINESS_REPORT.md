# AIVAULT AI Lawyer — Bot 04 前端整合前總盤點報告（Wave 4）

- 分支：`feat/ai-lawyer-bot04-frontend`
- 盤點時間：2026-12-19（台北時間）
- 狀態只用：`CONFIRMED` / `NOT VERIFIED` / `REQUIRES TEST` / `BLOCKED`
- 本報告只涵蓋前端。沒有部署、沒有寫入線上資料庫、沒有修改 `main`。

## 1. 前端模組與檔案地圖

| 檔案 | 階段 | 用途 |
|---|---|---|
| `ai-lawyer.html` | Phase 1 → Wave 4 | 獨立頁面：數位人舞台、對話、文件、引用、六輪攻防、工作台、Wave 3/4 面板 |
| `modules/ai-lawyer/frontend/app.js` | Phase 1 → Wave 4 | 主控；Wave 4 加入靜態離線預覽判斷 |
| `api/legal-api-client.js` | Phase 1 / Steps 1–3 | 11 條路由；`multiplexer` 與 `direct` 兩種傳輸 |
| `contracts/legal-contracts.js` | Steps 1–3 | Bot 01 20 欄位引用、查證狀態、模型執行狀態、機密資料防護、證據三層 |
| `contracts/wave3-contracts.js` | Wave 3 | 三源歸屬、6 階段問診、canonical JSON、snapshot_sha256、provenance manifest、QM-01～08、maskPii、法域、臺灣法定期間 |
| `contracts/wave4-contracts.js` | Wave 4 | 契約 10 類紅旗、時間軸一致性與急迫期間、4 角色詰問演練、臺灣裁判費、離線預覽判斷 |
| `avatar/digital-human-engine.js`、`avatar/lawyer-registry.js` | Phase 1 | WebGL/Canvas 數位人、律師角色 |
| `voice/voice-session-controller.js` | Phase 1 / Wave 2 | 語音 session、插話、音訊解鎖逾時保護 |
| `document/document-ocr-controller.js` | Phase 1 / Steps 1–3 | PDF.js / Tesseract.js、證據三層、確認流程 |
| `ui/confidentiality-gate.js` | Phase 1 | 保密同意 |
| `ui/citation-drawer.js` | Wave 2 | 20 欄位引用抽屜 |
| `ui/adversarial-viewer.js` | Wave 2 | 六輪攻防、不利事實固定顯示 |
| `ui/case-workbench.js`、`ui/wave2-controller.js` | Wave 2 / 3 | 時間軸、證據清單、5 種文書匯出 |
| `ui/wave3-controller.js` | Wave 3 | 問診面板、稽核快照與去個資匯出、法域與臺灣期間卡 |
| `ui/wave4-controller.js` | Wave 4 | 紅旗審閱、時間軸預警條、詰問演練、裁判費卡 |
| `utils/device-compat.js`、`utils/media-permission.js` | Phase 1 / Wave 2 | 裝置能力偵測、權限拒絕提示 |
| `styles/ai-lawyer.css` | 全部 | 樣式（含 390px 手機版） |
| `tests/frontend-*.test.mjs`、`tests/e2e-chromium.mjs` | 全部 | 單元測試與 headless Chromium E2E |
| `docs/PHASE1-ARCHITECTURE.md`、`docs/FRONTEND_READINESS_REPORT.md` | Phase 1 / Wave 4 | 架構說明與本報告 |

## 2. 已對齊的跨 bot 契約

| 來源 | 版本 | 前端對齊內容 |
|---|---|---|
| Bot 01 共用契約 | `feat/ai-lawyer-step1-3-contracts` `b1dc0989` | 20 欄位引用、5 種查證狀態、模型執行狀態、11 條路由、機密資料不進公開搜尋 |
| Bot 01 驗收標準 | 經 Bot 03 Wave 6 測試列出的 15 項（arch.md §9 + plan.md §10） | 見第 4 節對照表 |
| Bot 02 provenance manifest | Wave 6 `4af23988`，`provenance-manifest-v1` | 三層 manifest 與 `manifest_sha256` |
| Bot 03 Wave 3/4 | `tw-statutory-periods.mjs`、`jurisdiction-registry.mjs`、`reasoning-audit-log.mjs` | 8 種臺灣期間規則、5 項待查證條件、法域 TW/US/JP/EU/SG、canonical JSON 與 snapshot_sha256 |
| Bot 03 Wave 5 | `intake-interview-machine.mjs` | 6 階段問診、每輪最多 3 題、不得跳過不利事實確認 |
| Bot 03 Wave 7 | `provenance-tagger.mjs`、`quality-evaluator.mjs` | 三源列舉與標籤、禁止自動 CONFIRMED、QM-01～QM-08 |
| Bot 03 Wave 9 | `8c038e2f`，`contract-redflag-reviewer.mjs`、`timeline-consistency.mjs` | 10 類紅旗 rule_id／標題／樣式／修改方向、未確認證據降級、時間倒置／同日矛盾／≤30 日急迫期間 |
| Bot 03 Wave 10 | `ab4eab0b`，`hearing-drill-controller.mjs`、`tw-court-fee-estimator.mjs` | 4 角色、問題模板、偽證禁止與自認風險提醒原文、5 種費用程序與參考級距 |
| Bot 03 Wave 11 | `b62fa63b` | 僅讀取確認存在；本 Wave 未對齊其傳輸與匯出格式 |

### 需要 Bot 01 / Bot 03 確認的差異

- **調解聲請費級距**：Bot 03 Wave 10 的參考級距為「≤10 萬 1,000；≤50 萬 2,000；≤100 萬 3,000；以上 5,000」。全國法規資料庫的民事訴訟法第 77-20 條條文為「未滿 10 萬元免徵；10 萬元以上未滿 100 萬元 1,000 元；100 萬元以上未滿 500 萬元 2,000 元；500 萬元以上未滿 1,000 萬元 3,000 元；1,000 萬元以上 5,000 元」。前端預設用 Bot 03 參考級距，並提供條文級距選項；兩者都標 `RULE_ONLY` / `REQUIRES REVIEW`。此差異 **NOT VERIFIED**，需 Bot 03 與 Bot 02 核對。
- Bot 03 Wave 10 的 `REFERENCE_ONLY_NOTICE` 是「僅供參考，以司法院最新公告標準與法院裁定為準」；畫面依本次要求顯示「僅供參考，實際金額以司法院最新標準與法院裁定為準」，兩者都保留在資料中。

## 3. 自動化測試結果

| 檢查 | 結果 |
|---|---|
| `node --check`（所有前端 `.js` / `.mjs`） | CONFIRMED：全部通過 |
| `node --test modules/ai-lawyer/frontend/tests/*.test.mjs` | CONFIRMED：86/86 通過 |
| Chromium E2E 390x844（靜態離線預覽） | CONFIRMED：Wave 2/3/4 檢查通過；console error 0；page error 0；無橫向溢出 |
| Chromium E2E 1280x800（靜態離線預覽） | CONFIRMED：Wave 2/3/4 檢查通過；console error 0；page error 0；無橫向溢出 |
| `?transport=multiplexer` / `?transport=direct` | CONFIRMED：仍會發出健康檢查請求（各 1 次），行為未改 |
| 線上後端 multiplexer 實際串接 | NOT VERIFIED |
| 實機 Safari（iPhone / Mac） | REQUIRES TEST |
| Playwright WebKit | NOT VERIFIED（先前環境無法啟動） |

## 4. Bot 01 驗收標準 #1～#15 對照

| # | 驗收內容 | 前端相關實作 | 狀態 | 說明 |
|---|---|---|---|---|
| 1 | 能對同一法條查出不同歷史版本，且舊版本正文 hash 不變 | 引用抽屜顯示 version_label、content_sha256 | NOT VERIFIED | 依賴 Bot 02 法規版本資料 |
| 2 | 能依案件日期呈現可能適用版本，並指出過渡條款／日期不明 | 抽屜顯示半開區間 [effective_from, effective_to) | NOT VERIFIED | 版本選擇邏輯在後端 |
| 3 | 每一項法律結論都附 source_id、version_id、effective date、retrieved_at 及 verification_status | 20 欄位引用清單與抽屜 | NOT VERIFIED | 前端可顯示；結論由後端產生，尚未串接驗證 |
| 4 | 新聞／輿論永遠與法源、證據分區呈現 | manifest 將新聞類引用放入 Layer 2，且不允許 CONFIRMED | NOT VERIFIED | 前端沒有獨立輿論區塊 |
| 5 | 兩個不同案件的使用者無法互相讀取案件記憶、證據或媒體 | 無 | NOT VERIFIED | 屬資料庫 RLS，前端不負責 |
| 6 | 更正案件陳述後仍可追溯原始紀錄與更正原因 | 無 | NOT VERIFIED | 屬案件記憶層 |
| 7 | 12 個引擎均可取得同一份 provenance manifest，並揭露缺漏與不利事實 | 前端產生 `provenance-manifest-v1`；不利事實固定顯示 | NOT VERIFIED | 前端 manifest 尚未與 12 引擎整合驗證 |
| 8 | 沒有真實來源、模型或授權時，明確回報 NOT VERIFIED／BLOCKED，不產生虛構結論 | STRUCTURAL_OFFLINE 標示、離線預覽不探測後端、規則結果標 RULE_ONLY | CONFIRMED | 僅限前端顯示行為，由單元測試與 E2E 驗證 |
| 9 | 語音、影像、3D 化身、即時搜尋、正式資料匯入分別驗收，不以靜態展示頁代替 | 各功能分開實作 | REQUIRES TEST | 實機與正式環境尚未驗收 |
| 10 | 所有新增資料庫變更均須提供可回復方案 | 無 | NOT VERIFIED | 前端沒有資料庫變更 |
| 11 | 事實辨識：客戶陳述、文件記載、AI 推論三者分開 | 三源徽章、禁止客戶陳述／AI 推論自動 CONFIRMED | CONFIRMED | 前端顯示與正規化邏輯，由測試驗證 |
| 12 | 攻防：至少提供一項最強反方論點及其證據/法源依據 | 六輪攻防檢視器顯示反方輪次與引用 | NOT VERIFIED | 內容需後端產生；目前只有結構範例 |
| 13 | 文件：所有引文可點回來源；未知事實以待填欄位呈現，不得自行補造 | 引用 chip 開啟抽屜；文書範本保留待填欄位 | CONFIRMED | 前端行為，由 Wave 2 測試驗證 |
| 14 | 即時語音：雙向音訊、可打斷、轉錄、錯誤恢復、權限拒絕提示 | 語音控制器、插話、權限拒絕提示 | REQUIRES TEST | headless Chromium 已測權限拒絕；實機語音未測 |
| 15 | 零支出檢查：無付費服務啟用、無付費 API 呼叫、無超額計費風險未披露 | 僅使用免費開源前端元件與瀏覽器 API | CONFIRMED | 本分支未新增付費服務 |

## 5. 已知限制

- 靜態離線預覽：`?transport=offline`，或在 localhost / 127.0.0.1 且未指定 transport、mux、api 參數時啟用；不發出健康檢查請求，顯示「靜態離線預覽（未連線後端，STRUCTURAL_OFFLINE）」。
- 時間軸「登錄順序與日期順序不一致」是前端補充的倒置判斷；Bot 03 原本使用 sequence_after 與原因／結果關鍵詞。
- 紅旗掃描是關鍵詞規則，可能漏判或誤判，所有結果都需要人工覆核。
- 演練問題依頁面上的不利事實、時間軸問題與急迫期間產生；沒有素材時每個角色顯示 1 題基本說明問題（與 Bot 03 相同）。
