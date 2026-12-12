# 天衡第二階段｜真實測試紀錄

- 執行時間：2026-12-12 22:00（Asia/Taipei，UTC+8）
- 執行環境：Grok Bot 工作機（Linux），Node v24.22.3，Google Chrome（headless），Python Playwright 搭配系統 Chrome
- 基底：main @ 2b4ff823；分支 `tianheng-phase2-legal`
- 法規資料：`node modules/tianheng-blind-sim/tools/fetch-legal-sources.mjs` 於 2026-12-12 從全國法規資料庫抓取（抓取時間與 SHA-256 存於 data/legal/*.json 及 raw/*.meta.json）
- 付費服務／模型 API：未使用。Supabase：未修改（瀏覽器檢查時頁面只做既有的唯讀載入）。

| 編號 | 測試 | 命令 | 輸入 | 預期 | 實際 | 結果 |
|---|---|---|---|---|---|---|
| A | 法條來源 | `node --test tests/legal-phase2.test.mjs` | data/legal/audit-act.json，第1、2、10、14、15、16、40、41、42、65、67、69、71、72條 | 每條含官方 LawSingle 網址、抓取時間、SHA-256 可重算；第10條原文逐字相符 | 全部相符 | PASS |
| B | 法條版本 | 同上 | 沿革9筆＋1998-11-11、2015-06-17 歷史版本＋現行版 | 第41條於 2015-12-09 版變動（新增「應評核」）、適用起點 2015-12-09；第10條起點 NOT VERIFIED；生效日以第82條＋中央法規標準法第13條推定 2015-12-11 並標 DERIVED；第38條刪除提示 | 皆如預期 | PASS |
| C | 四種法律解釋 | 同上 | 15 條測試條文 | 每條四種方法、八欄齊備；article_text 與原文逐字相同；推理不含原文冒充；第16條「前二條」→第14、15條；施行細則援引第十六條；第1條無目的條款 | 皆如預期 | PASS |
| D | 法律三段論 | 同上 | 每條「書證查證支持」測試情境 | 大前提＝官方原文＋要件；小前提＝事實；結論 elements_supported 且 is_audit_decision=false、is_illegality_finding=false | 皆如預期 | PASS |
| E | 構成要件涵攝 | 同上 | 「僅資料異常」情境；第40條反證情境 | 要件片段皆為原文子字串；逐項比對；僅異常時第一要件＝未證明、不得成立；第40條反證→要件不符 | 皆如預期 | PASS |
| F | 反方論證（含第10條 AI 特別測試） | 同上 | ARTICLE10_SCENARIOS S1（AI 輔助＋書面覆核）、S2（AI 未覆核即採用） | S1 要件均獲支持；S2 無法判斷並有反方論證與不利證據；不預設違法；AI 錯誤不等於個人責任；S2 的 AI「違失」結論不得列為審計判斷 | 皆如預期 | PASS |
| G | 法律來源追溯 | 同上 | 第10、16、41條解釋之所有 legal_basis 來源編號；竄改雜湊之編號 | 全部回溯且重算 SHA-256 相符；竄改者失敗 | 皆如預期 | PASS |
| H | 證據不足 | 同上 | 第10條無事實 | 結論 undetermined；4 項未證明；人工判斷事項≥4；判決／學說 NOT VERIFIED 且不列項目 | 皆如預期 | PASS |
| I-1 | PDF 匯出（完整報告） | 同上（測試 I） | buildReportHtml(含 legal_analysis) → Chrome --print-to-pdf → pdftotext | 第1–17章不變、第18–25章依序接在第17章後；PDF 可抽出第18–25章標題及第10條原文 | PDF 18 頁，各章均在 | PASS |
| I-2 | 列印預覽（瀏覽器） | `python3 modules/tianheng-blind-sim/tests/legal_phase2_browser_check.py` | 本機 http.server 開啟 ai-tax-jarvis-command.html，按「預覽第18–25章報告」並列印為 PDF | 預覽與 PDF 皆含第18–25章 | 皆如預期（28/28 檢查 PASS） | PASS |
| I-3 | 頁面上「執行模擬→匯出專案報告」連資料庫之端對端匯出 | — | — | — | 未執行（需從後端匯入資料；本次未操作） | NOT VERIFIED |
| J-1 | 舊有天衡功能回歸（node） | `cd modules/tianheng-blind-sim && node --test tests/*.test.mjs` | 既有 93 項測試 | 與 main 相同 | 施工前 main：91 pass／2 fail；施工後：91 pass／2 fail，失敗的是同樣兩項 WebKit 實機檢查（工作機未安裝 Playwright WebKit：Executable doesn't exist），與本次變更無關 | PASS（無新增失敗）；兩項 WebKit 檢查 NOT VERIFIED |
| J-2 | 舊有天衡功能回歸（瀏覽器） | 同 I-2 | 桌機 1366、手機 390 | 既有 #siafic-dash、匯入／執行／匯出按鈕、人工九項清單仍在；人工勾選不被自動改變；無法律模組 JS 例外；手機不橫向溢出 | 皆如預期 | PASS |
| 九項 | 九項驗收自動檢查 | node 測試＋頁面即時執行 runAcceptanceChecks | — | 9 項各由實際函式重跑並 PASS | 9/9 PASS | PASS（自動檢查；正式驗收待 ChatGPT 獨立執行） |

## 未完成／NOT VERIFIED
- 司法裁判、司法院解釋、審計部函釋、學說：未自官方來源取得，第20章學說部分與第22章僅列 NOT VERIFIED 及待研究項目。
- 審計法全法施行日期：官方頁面未直接載明；生效日為依條文推定（DERIVED）。
- 早於 1998-11-11 版之條文內容、立法理由：未抓取。
- 第9條類推至 AI 工具、審計人員因 AI 錯誤之個人責任（公務員服務法、懲戒法、國家賠償法未抓取）：NOT VERIFIED。
- 連資料庫之端對端「執行模擬→匯出」：NOT VERIFIED（程式已在 runSimulation 中附加 legal_analysis）。
