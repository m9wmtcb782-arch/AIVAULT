# AIVAULT AI Lawyer — Bot 04 前端整合前總盤點報告（Wave 8）

- 分支：`feat/ai-lawyer-bot04-frontend`
- 盤點時間：2026-12-26（台北時間，Wave 8 更新）
- 狀態只用：`CONFIRMED` / `NOT VERIFIED` / `REQUIRES TEST` / `BLOCKED`
- 本報告只涵蓋前端。沒有部署、沒有寫入線上資料庫、沒有修改 `main`。

## Wave 8 更新（2026-12-26）

| 項目 | 內容 | 狀態 |
|---|---|---|
| 強制執行費進位 | 對齊 Bot 03 Wave 19（`origin/feat/ai-lawyer-bot03-reasoning` `1e609cef`）：《強制執行法》第 28-2 條未滿 5,000 元免徵；5,000 元以上 `Math.ceil(金額 / 100) × 0.7`，並輸出 `rounding_basis`，維持 `REQUIRES REVIEW`。邊界：4999→0、5000→35、5001→35.7、5050→35.7、5100→35.7、100001→700.7、1000000→7000 | CONFIRMED（單元測試逐欄比對 Bot 03 `rounding_basis`） |
| 民事裁判費萬元進位 | 《民事訴訟法》第 77-13 條／第 77-16 條原本已採各級距內萬元進位；Wave 8 補上與 Bot 03 Wave 19 相同的 `rounding_basis`（含上訴 `appeal_rule`）。100001→第一審 1,100／上訴 1,650；1000000→10,000／15,000 | CONFIRMED（與 Bot 03 逐欄一致） |
| 期間法條 12/12 | 對齊 Bot 02 Wave 13（`7b5d6076`）`verified-period-statutes-snapshot.json`，snapshot_sha256 `e4f197d8c5241a39d0f958e65541774e3c0618009b2c07516b1a912a00d01ef2`。抗告 10 日由 PENDING 升級：民事訴訟法第 487 條 `a6e67281…f050`、刑事訴訟法第 406 條 `eb9424e5…af48`，仍標示 `NOT VERIFIED（待公報人工複核）` | CONFIRMED（12 條 content_sha256 與快照逐字重算一致） |
| 範例相對日期 | 3 組虛構範例以 2026-12-26 為錨點，載入時依瀏覽器當地日期整批平移（ISO 與「YYYY年M月D日」），保留時間軸倒置、同日矛盾與 ≤30 日急迫警示 | CONFIRMED（2026-12-26～2031-12-31 多個日期測試） |
| `*.github.io` 預設離線 | 主機名稱以 `.github.io` 結尾且未指定 `?transport=` 時，預設離線規則模式，不做健康檢查；明確 `?transport=multiplexer|direct|offline` 行為不變 | CONFIRMED（E2E 以 host-resolver 模擬 `m9wmtcb782-arch.github.io`：0 後端請求、0 錯誤） |

- 單元測試：`node --test modules/ai-lawyer/frontend/tests/*.test.mjs` → 119/119 通過（新增 Wave 8 測試 7 項）。
- E2E：headless Chromium，臨時連接埠 0，390x844 與 1280x800 → 0 console error、0 page error、0 水平溢出；Wave 8 費用邊界、12/12 期間、範例急迫警示皆通過。
- 範圍：只修改 `modules/ai-lawyer/frontend/**`；未修改 `ai-lawyer.html`、`aivault-home.html`、`index.html`、workflow、`main` 或任何線上資料庫；費用 $0。

## 1. 前端模組與檔案地圖

| 檔案 | 階段 | 用途 |
|---|---|---|
| `ai-lawyer.html` | Phase 1 → Wave 4 | 獨立頁面：數位人舞台、對話、文件、引用、六輪攻防、工作台、Wave 3/4 面板 |
| `modules/ai-lawyer/frontend/app.js` | Phase 1 → Wave 4 | 主控；Wave 4 加入靜態離線預覽判斷 |
| `api/legal-api-client.js` | Phase 1 / Steps 1–3 | 11 條路由；`multiplexer` 與 `direct` 兩種傳輸 |
| `contracts/legal-contracts.js` | Steps 1–3 | Bot 01 20 欄位引用、查證狀態、模型執行狀態、機密資料防護、證據三層 |
| `contracts/wave3-contracts.js` | Wave 3 | 三源歸屬、6 階段問診、canonical JSON、snapshot_sha256、provenance manifest、QM-01～08、maskPii、法域、臺灣法定期間 |
| `contracts/wave4-contracts.js` | Wave 4 / Wave 5 / Wave 6 | 契約 10 類紅旗、時間軸一致性與急迫期間、4 角色詰問演練、臺灣裁判費（Wave 5 起調解預設改為 Bot 03 Wave 14 第 77-20 條級距）、離線預覽判斷 |
| `contracts/wave5-contracts.js` | Wave 5 | 多法域法律聲明字典（逐字取自 Bot 03 Wave 12）、引用查證附錄與 `[待補填]` 缺漏清單（對齊 Bot 03 Wave 11）、案件隱私封存（對齊 Bot 02 Wave 9 `case-export-v1`）、二次確認清除規則 |
| `contracts/wave6-contracts.js` | Wave 6 | 對造書狀結構化反駁分析（移植 Bot 03 Wave 15 `opponent-brief-analyzer.mjs`）、9 類爭點分類（逐字取自 Bot 03 Wave 15 `tw-issue-taxonomy.mjs`）、強制執行費規則（Bot 03 Wave 14）、法條 SHA-256 出處（Bot 02 Wave 10 快照） |
| `contracts/wave7-contracts.js` | Wave 7 | 臺灣期間法條 SHA-256 出處（Bot 02 Wave 11 快照）、抗告 PENDING、3 個虛構範例案情資料與檢查 |
| `ui/wave7-controller.js` | Wave 7 | 法定期間卡法條出處區塊、「一鍵載入去識別化範例案情」列與「清空重來」 |
| `contracts/wave3-contracts.js` | Wave 3 / Wave 7 | 三源歸屬、6 階段問診、canonical JSON、snapshot_sha256、provenance manifest、QM-01～08、maskPii、法域、臺灣法定期間（Wave 7 新增民法 126、127 與民事訴訟法 516 三條規則） |
| `ui/wave6-controller.js` | Wave 6 | 「對造書狀結構化反駁分析」面板、「案件爭點分類與爭點樹（9 類）」面板、裁判費卡法條出處區塊 |
| `ui/wave5-controller.js` | Wave 5 | 頁首／文書區／開庭模擬區法域聲明與徽章、「案件隱私匯出與本機清除」面板、二次確認清除 |
| `avatar/digital-human-engine.js`、`avatar/lawyer-registry.js` | Phase 1 | WebGL/Canvas 數位人、律師角色 |
| `voice/voice-session-controller.js` | Phase 1 / Wave 2 | 語音 session、插話、音訊解鎖逾時保護 |
| `document/document-ocr-controller.js` | Phase 1 / Steps 1–3 | PDF.js / Tesseract.js、證據三層、確認流程 |
| `ui/confidentiality-gate.js` | Phase 1 | 保密同意 |
| `ui/citation-drawer.js` | Wave 2 | 20 欄位引用抽屜 |
| `ui/adversarial-viewer.js` | Wave 2 | 六輪攻防、不利事實固定顯示 |
| `ui/case-workbench.js`、`ui/wave2-controller.js` | Wave 2 / 3 / 5 | 時間軸、證據清單、5 種文書匯出（Wave 5：`.md` / `.txt` / 列印 PDF 預覽附引用查證附錄、待補填清單、法域聲明） |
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
| Bot 03 Wave 11 | `b62fa63b`，`templates/document-export-formatter.mjs` | 5 種文書 `.md` / `.txt` / 列印 PDF 預覽加入「引用查證附錄」（`citation_id`、引用、`origin_type`、`verification_status`、未查證標示「未查證／待查證（狀態）」，已查證顯示「已查證」）與「待補填欄位清單」（`[待補填] ph-N｜段落｜內容`，依段落＋內容去重並計次）；前端另把結構範本的 `［待填］`／`〔待填〕` 也列為待補填；附非持牌律師／需人工覆核聲明與模型執行狀態 |
| Bot 03 Wave 12 | `a26d61ca`，`i18n/legal-disclaimers.mjs` | TW/US/JP/EU/SG 與 UNKNOWN 的聲明原文逐字複製；切換法域時頁首聲明與徽章、文書預覽與匯出、開庭模擬區同步更新；查證狀態標籤依法域顯示（例如 JP：確認済み（已確認）） |
| Bot 03 Wave 13 | `eabc7941` | 唯讀確認 `legal-disclaimers.mjs`、`document-export-formatter.mjs` 與 Wave 12/11 相同 |
| Bot 03 Wave 14 | `59c209cd`，`rules/tw-court-fee-estimator.mjs` | 調解聲請費依第 77-20 條校準；前端預設級距改為 `statute_77_20`，Wave 10 舊級距保留為比對選項；`REFERENCE_ONLY_NOTICE` 同步為「實際金額以司法院最新公告及法院裁定為準」。Wave 14 新增的強制執行費（強制執行法第 28-2 條）前端尚未加入 |
| Bot 02 Wave 9 | `8676d17d`，`case-memory/case-privacy-lifecycle.mjs` | 匯出欄位對齊 `export_version: "case-export-v1"`、`scope: "(user_id, case_id)"`、`case`、`timeline`、`facts`、`evidence`（含 `unconfirmed_ocr`）、`debate_rounds`、`citation_audits`、`reasoning_audit_snapshots`、`counts`、`provenance_manifest`、`provenance_manifest_valid`，另保留前端欄位 `case_metadata`、`intake`、`evidence_records`、`citations`、`adversarial_rounds`、`exported_at`、`manifest_sha256`、`archive_sha256` 與本機封存聲明。刪除確認對齊 `confirm_case_id === case_id`：二次確認需勾選確認框，並輸入「清除本案本機暫存」或本案案件編號（離線時為 `local-browser-case`） |
| Bot 03 Wave 14 | `59c209cd`，`rules/tw-court-fee-estimator.mjs` | 強制執行費：未滿 5,000 元免徵；5,000 元以上 × 0.008 後 `Math.round`；非財產權執行參考定額 3,000 元。前端裁判費卡新增「民事強制執行（財產權）」「民事強制執行（非財產權）」 |
| Bot 03 Wave 15 | `d0195aa6`，`analysis/opponent-brief-analyzer.mjs` | 書狀類型、逐句擷取主張、法條與判決字號正規表示式、日期／金額／否認衝突判斷、反駁角度與補證清單文字、`RULE_ONLY`／`REQUIRES REVIEW`／`no_win_rate_prediction`。差異：Bot 03 在引用出現於已驗證清單時可標 CONFIRMED；前端依 Wave 6 要求一律顯示 NOT VERIFIED |
| Bot 03 Wave 15 | `d0195aa6`，`rules/tw-issue-taxonomy.mjs` | 9 類爭點分類（含第 9 類 `commercial_contract_breach`「商事契約／買賣承攬／合資違約」）的爭點樹、證據清單、常見對造抗辯、檢索主題與關鍵詞逐字複製 |
| Bot 02 Wave 10 | `31506f6b`，`data/ai-lawyer/verified-fee-statutes-snapshot.json` | 5 條條文的 `content_sha256`（77-13、77-16、77-19、77-20、28-2）與 `snapshot_sha256` `7b37cde2…44b1`；快照本身標 `NOT VERIFIED`，說明為「尚未與總統府公報逐字核對」，前端顯示「NOT VERIFIED（待公報人工複核）」 |
| Bot 03 Wave 16 | `614c7548` | 唯讀確認：對造書狀分析器、爭點分類未變更；裁判費估算只加上快照驗證包裝，計算規則未變。Wave 16 的雜湊相符只代表與全國法規資料庫文字一致，不等於公報複核，前端維持 NOT VERIFIED |
| Bot 02 Wave 11 | `b97856e8` | 唯讀確認：新增期間法條快照，未變更費用法條快照 |
| Bot 02 Wave 11 | `b97856e8`，`data/ai-lawyer/verified-period-statutes-snapshot.json` | 10 條期間法條的 `content_sha256`（民法 125/126/127/197、民事訴訟法 440/516、刑事訴訟法 237/349、訴願法 14、行政訴訟法 106）與 `snapshot_sha256` `9ca37b84…785d` 逐字嵌入；快照標 `NOT VERIFIED`，說明「尚未與總統府公報逐字核對」，前端顯示「NOT VERIFIED（待公報人工複核）」。此版本快照不含民事訴訟法 487 與刑事訴訟法 406 |
| Bot 03 Wave 17 | `8b6b6b7f`，`rules/statute-snapshot-verifier.mjs` | 期間規則對應條文；抗告 10 日對應民事訴訟法 487 與刑事訴訟法 406，「不在 Bot 02 期間快照的 10 條內，因此一律維持待核驗」 |
| Bot 02 Wave 13 | `7b5d6076` | 期間快照擴充為 12 條，新增民事訴訟法 487（`a6e67281…f050`）與刑事訴訟法 406（`eb9424e5…af48`），原 10 條雜湊不變，`snapshot_sha256` 變為 `e4f197d8…1ef2`。本次任務指定對齊 Wave 11 並將抗告標為 PENDING，前端維持 PENDING，未顯示這兩個新雜湊；是否改用 Wave 13 快照待 Bot 01 決定 |
| Bot 03 Wave 18 | `3b81e6f1` | 唯讀確認：瀏覽器可用的離線規則包，未改變前端已對齊的規則內容 |
| Bot 03 Wave 19 | `1e609cef`，`rules/tw-court-fee-estimator.mjs` | 強制執行費改依條文逐字「每百元收七角，其畸零之數不滿百元者，以百元計算」：ceil(金額 / 100) × 0.7。前端目前仍是 Wave 6 依 Wave 14 的 `Math.round(金額 × 0.008)`（即千分之八），與條文及 Wave 19 不一致，尚未更新。第 77-13 條改以萬元為單位進位；前端原本就以萬元為單位，計算結果一致。第 77-14 條仍不在費用快照中 |

### 需要 Bot 01 / Bot 03 確認的差異

- **調解聲請費級距（Wave 5 更新）**：Bot 03 Wave 14 `59c209cd` 已把調解級距依民事訴訟法第 77-20 條校準為「未滿 10 萬元免徵；10 萬元以上未滿 100 萬元 1,000 元；100 萬元以上未滿 500 萬元 2,000 元；500 萬元以上未滿 1,000 萬元 3,000 元；1,000 萬元以上 5,000 元」，並註明「未滿」邊界。前端預設已改為此級距，舊的 Wave 10 參考級距只保留為比對選項。前端與 Bot 03 Wave 14 的對齊為 CONFIRMED（單元測試）；司法院實際公告與加徵（第 77-27 條）仍為 NOT VERIFIED。
- **案件清除範圍**：Bot 02 Wave 9 的刪除是伺服器端單一案件串聯刪除，若案件有不可變推理稽核快照會回 `CASE_DELETE_BLOCKED_BY_IMMUTABLE_AUDIT_SNAPSHOTS`。前端清除只刪本瀏覽器的本案暫存（時間軸、問診事實與記憶體狀態），不呼叫伺服器，也不影響伺服器資料；兩者用途不同，伺服器端刪除串接為 NOT VERIFIED。
- Bot 03 Wave 10 的 `REFERENCE_ONLY_NOTICE` 是「僅供參考，以司法院最新公告標準與法院裁定為準」；畫面依本次要求顯示「僅供參考，實際金額以司法院最新標準與法院裁定為準」，兩者都保留在資料中。

## 3. 自動化測試結果

| 檢查 | 結果 |
|---|---|
| `node --check`（所有前端 `.js` / `.mjs`） | CONFIRMED：全部通過 |
| `node --test modules/ai-lawyer/frontend/tests/*.test.mjs` | CONFIRMED：112/112 通過（其中 Wave 7 測試 6 項） |
| Chromium E2E 390x844（靜態離線預覽） | CONFIRMED：Wave 2/3/4/5/6/7 檢查通過；console error 0；page error 0；無橫向溢出 |
| Chromium E2E 1280x800（靜態離線預覽） | CONFIRMED：Wave 2/3/4/5/6/7 檢查通過；console error 0；page error 0；無橫向溢出 |
| `?transport=multiplexer` / `?transport=direct` | CONFIRMED：仍會發出健康檢查請求（各 1 次），行為未改 |
| 線上後端 multiplexer 實際串接 | NOT VERIFIED |
| 實機 Safari（iPhone / Mac） | REQUIRES TEST |
| Playwright WebKit | NOT VERIFIED（先前環境無法啟動） |

### Wave 5 E2E 檢查（兩種尺寸皆通過）

- 5 種文書 × `.txt` / `.md` 共 10 個下載檔都含引用查證附錄表頭、待補填清單、非持牌律師聲明、模型執行狀態與法域；列印 PDF 預覽與畫面上的文書預覽也含附錄。
- TW / US / JP / EU / SG 逐一切換：徽章、頁首、文書區、預覽、開庭模擬區都顯示該法域聲明；非臺灣時開庭模擬區顯示非臺灣提醒，臺灣期間卡與裁判費卡維持鎖定。SG 匯出檔含新加坡聲明。
- 隱私匯出 JSON 含全部案件區塊、`provenance-manifest-v1` 與 64 字元 `manifest_sha256`，並聲明沒有寫入線上資料庫。
- 二次確認清除：確認面板初始隱藏；只勾選或輸入錯誤文字時最終按鈕仍停用；勾選＋正確文字後才可清除；清除後時間軸由 16 筆變 0 筆，本機儲存鍵已移除，並顯示清除後稽核通知。
- 清除流程後無橫向溢出，console error 0、page error 0。

### Wave 6 E2E 檢查（兩種尺寸皆通過）

- E2E 改用臨時空閒連接埠（port 0），不再固定使用 8796。
- 貼上對造書狀：主張歸屬 CLIENT_STATEMENT 並顯示降級提示；法條以紅色、判決字號以黃色 NOT VERIFIED 徽章標示，結果中沒有任何 CONFIRMED；偵測到「日期不在我方時間軸」的衝突；反駁角度與補證清單都標 RULE_ONLY、AI_INFERENCE、REQUIRES REVIEW；顯示「無勝訴率」且沒有百分比。
- 從已上傳文件匯入：OCR_RESULT 時降級為 CLIENT_STATEMENT；經使用者確認為 CONFIRMED_EVIDENCE 後標示 DOCUMENT_RECORD。
- 強制執行費：4,999 → 0 元、5,000 → 40 元、100,000 → 800 元；出處顯示強制執行法第 28-2 條、SHA-256、RULE_ONLY 與 NOT VERIFIED（待公報人工複核）。其他費用類型也顯示對應 SHA-256；非臺灣法域時費用卡鎖定且出處區塊隱藏。
- 爭點分類下拉列出 9 類，第 9 類為 commercial_contract_breach；選取後顯示 7 個爭點與 5 項證據；關鍵詞建議可指向第 9 類。
- Wave 6 流程後無橫向溢出，console error 0、page error 0。

### Wave 7 E2E 檢查（兩種尺寸皆通過）

- 法定期間卡：10 條期間法條對應的 10 個規則都顯示完整 64 字元 SHA-256、RULE_ONLY 與「NOT VERIFIED（待公報人工複核）」；抗告 10 日顯示民事訴訟法 487、刑事訴訟法 406 與 PENDING，且沒有 SHA-256。非臺灣法域時出處區塊標示鎖定且不顯示雜湊，切回臺灣後恢復。
- 範例列：可見「範例資料（虛構，非真實判例）」，3 個範例按鈕與「清空重來」，按鈕高度至少 44px。
- 3 個範例逐一載入：案件概要與事實帶有範例標示；時間軸 4 筆並出現時間軸警示與 ≤30 日急迫期間；契約紅旗有命中且顯示未確認降級；對造書狀分析有主張、歸屬 CLIENT_STATEMENT、有衝突並顯示無勝訴率；爭點分類、法定期間規則與起算日、裁判費類型與金額都已帶入；文書預覽含範例概要；相關面板沒有 CONFIRMED 徽章。
- 「清空重來」：概要、時間軸、範例事實、對造書狀、紅旗手動文字與結果、爭點分類、裁判費金額都回到空白；頁首法域聲明與揭露橫幅維持不變。
- 全程無橫向溢出，console error 0、page error 0。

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
| 12 | 攻防：至少提供一項最強反方論點及其證據/法源依據 | 六輪攻防檢視器顯示反方輪次與引用；Wave 6 對造書狀分析列出反駁角度與衝突點 | NOT VERIFIED | 內容需後端產生；前端 Wave 6 分析為規則推論（RULE_ONLY），需人工覆核 |
| 13 | 文件：所有引文可點回來源；未知事實以待填欄位呈現，不得自行補造 | 引用 chip 開啟抽屜；文書範本保留待填欄位；Wave 5 匯出附引用查證附錄與待補填清單 | CONFIRMED | 前端行為，由 Wave 2 與 Wave 5 測試驗證 |
| 14 | 即時語音：雙向音訊、可打斷、轉錄、錯誤恢復、權限拒絕提示 | 語音控制器、插話、權限拒絕提示 | REQUIRES TEST | headless Chromium 已測權限拒絕；實機語音未測 |
| 15 | 零支出檢查：無付費服務啟用、無付費 API 呼叫、無超額計費風險未披露 | 僅使用免費開源前端元件與瀏覽器 API | CONFIRMED | 本分支未新增付費服務 |

## 5. 已知限制

- 靜態離線預覽：`?transport=offline`，或在 localhost / 127.0.0.1 且未指定 transport、mux、api 參數時啟用；不發出健康檢查請求，顯示「靜態離線預覽（未連線後端，STRUCTURAL_OFFLINE）」。
- 時間軸「登錄順序與日期順序不一致」是前端補充的倒置判斷；Bot 03 原本使用 sequence_after 與原因／結果關鍵詞。
- 紅旗掃描是關鍵詞規則，可能漏判或誤判，所有結果都需要人工覆核。
- 演練問題依頁面上的不利事實、時間軸問題與急迫期間產生；沒有素材時每個角色顯示 1 題基本說明問題（與 Bot 03 相同）。
- Wave 5：Bot 02 匯出中的 `reasoning_audit_snapshots` 在前端沒有對應資料，封存中固定為空陣列；`user_id` 在離線本機封存中為 null。
- Wave 5 所列「強制執行費尚未加入」已在 Wave 6 完成。
- Wave 5：清除後以重新載入頁面重設記憶體狀態，稽核通知在重新載入後顯示一次。
- Wave 6：《民事訴訟法》第 77-14 條（非財產權第一審）不在 Bot 02 Wave 10 快照中，該費用類型顯示「無 SHA-256 摘要」。
- Wave 6：衝突判斷沿用 Bot 03 規則：只比對日期是否出現在我方時間軸、金額是否出現在我方已確認證據或事實中，屬關鍵詞／數值比對，可能漏判或誤判。
- Wave 6：對造引用一律標 NOT VERIFIED，即使該引用已在其他已驗證清單中。
- Wave 6 所述強制執行費 `Math.round(金額 × 0.008)` 已在 Wave 8 改為 Bot 03 Wave 19 的百元進位（每百元七角）；費率與金額仍為 `REQUIRES REVIEW`，以司法院最新公告及法院裁定為準。
- Wave 7 所述範例固定日期已在 Wave 8 改為相對瀏覽器當天；範例案情仍全部是虛構資料。
- Wave 7：「清空重來」只清除範例帶入的欄位與面板（時間軸、概要、紅旗手動文字、對造書狀、爭點分類、法定期間、裁判費），不刪除使用者上傳的文件，也不清除保密同意。
- Wave 7：範例事實顯示在範例列下方的專屬清單，沒有寫入 6 階段問診的事實清單。
- Wave 8：期間法條 12/12 皆為 `NOT VERIFIED`，尚未與總統府公報逐字核對，需人工複核。
- Wave 8：在 `*.github.io` 明確加上 `?transport=multiplexer` 或 `?transport=direct` 仍會嘗試連線後端；GitHub Pages 沒有後端，會出現 404，這是刻意保留的明確切換行為。
- Wave 8：E2E 只涵蓋 headless Chromium；實機 Safari／iPhone 為 REQUIRES TEST。
