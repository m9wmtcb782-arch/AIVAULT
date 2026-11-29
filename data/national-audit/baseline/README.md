# 審計部審核意見基準資料（NAO audit-findings baseline）

> 契約說明（沿用 main 上原本的佔位文字）：比對引擎只在本檔存在而且可以追溯時，才計算漏查率與誤判率。
> 檔案沒到位時，兩個比率都必須標成 BLOCKED。**天衡推理不得讀取此檔。**

AIVAULT 第一基地「天衡 AI × 審計部 AI 雙盲模擬中心」比對引擎用的**官方基準答案**。
內容是審計部在公開審核報告裡實際提出的審核意見，用來算漏查率和誤判率。

> 審核意見是審計機關對預算執行、計畫績效和財務管理的查核意見與改善建議，
> **不是**違法或舞弊的認定。本資料不對任何意見另行分級或下結論。

## 來源（全部是官方原檔，未改寫）

| 檔案（raw/） | 報告 | 期間 | 發布日 |
|---|---|---|---|
| NAO-112-114-疫後強化經濟與社會韌性特別決算審核報告.pdf（+ Word.zip） | 中央政府疫後強化經濟與社會韌性及全民共享經濟成果特別決算審核報告 | 112–114 年度 | 2026-07-24 |
| NAO-114-前瞻基礎建設計畫第5期特別決算審核報告.pdf（+ Word.zip） | 中央政府前瞻基礎建設計畫第 5 期特別決算審核報告 | 114 年度 | 2026-07-24 |
| NAO-114-中央政府總決算審核報告-第1冊.pdf | 114 年度中央政府總決算審核報告 第 1 冊 | 114 年度 | 2026-07-24 |
| NAO-114-中央政府總決算審核報告-第2冊.pdf | 114 年度中央政府總決算審核報告 第 2 冊 | 114 年度 | 2026-07-24 |

- 列表頁：https://auditreport.audit.gov.tw/ （總決算審核報告、特別決算審核報告兩個分頁），以及 https://www.audit.gov.tw/p/412-1000-90.php
- 每個檔案的下載網址、下載時間、大小和 SHA-256 都記在 `manifest.json`。
- 第 1 冊和第 2 冊的 Word.zip（184 MB／61 MB）超過或接近 GitHub 的單檔上限，所以**沒有提交**到 git，
  只放在 box 的 `/workspace/audit-findings-baseline/data/national-audit/baseline/raw/`。

## 年度對應

- 「114 年度疫後特別預算」其實沒有單一年度的審核報告。疫後特別預算的執行期間是 112 到 114 年度，
  審計部發布的是 **112–114 年度三年合計的特別決算審核報告**。所以本資料的疫後數字都是三年合計。
- 前瞻第 5 期特別預算只執行 114 年度一年，第 1 到第 4 期已經在先前另外發布審核報告。
  總決算第 1 冊也有一則第 1 到第 5 期的整體意見。

## 範圍

| 查核方向（focus_area） | 取用章節 |
|---|---|
| pandemic_recovery_special_budget | 疫後特別決算 甲、參、重要審核意見（全部） |
| forward_looking_infrastructure | 前瞻第 5 期特別決算 甲、參、一～九（全部）；第 1 冊 甲、壹 審核意見摘述「四」 |
| central_fiscal_structure | 第 1 冊 甲、壹 審核意見摘述「一、二、三」；第 2 冊 丙、拾 財政部主管（一）（二）；丙、貳 行政院主管（二十三）；丙、貳拾陸 直轄市及縣市政府（一） |

第 1 冊甲、壹的摘述「五」講經濟部韌性特別預算，不在三個方向內，所以沒有收。

### 格式與筆數

- `findings.json` 符合契約 `docs/tianheng-audit/findings-baseline.schema.json`
  （`format: tianheng-official-audit-findings-baseline-v1`，`origin: OFFICIAL_AUDIT_REPORT`），已用 jsonschema 驗證通過。
- `cases`：84 則不重複的官方審核意見，全部是正例（`anomaly: true`）。
  依方向分：post_covid_special_budget 16、forward_infrastructure 60、central_fiscal_structure 8。
- `volume1_summaries`：第 1 冊甲、壹的 4 則摘述（前瞻 1、財政結構 3），以 `summary_of_finding_ids` 連到 cases 裡的詳細意見。
  因為和詳細意見重複，所以不列入 cases。
- 官方沒有提供明確的負例（`anomaly: false`），本資料也不自己編。依契約，**誤判率仍然是 BLOCKED**，只有漏查率可以算。
- 每個 case 都有 `subject_key`（finding_id）、`fiscal_year`、`agency`、`title`、`finding_text`、`direction`、`page`、`source_sha256`、`official_url`、`original_filename`。
  另外保留詳細欄位：原文標題、建議、據復、金額、印刷頁碼、Word 來源段落。

## 怎麼擷取

1. 一則「審核意見」是指審計部正式函請機關處理的段落，也就是有「經函請／經本部函請／經依審計法…函請」的段落。
   機關自己的函文和「據復」之後的內容都排除。第 1 冊的摘述則以「…允宜…」那一句當作建議。
2. 文字逐字取自官方 Word 版的同一段落，只去掉段首的全形空白。
   摘錄超過 700 字時，從句子邊界截掉開頭，並標 `excerpt_truncated_start`。
3. 頁碼是拿摘錄文字去比對官方 PDF 文字（`pdftotext`，不分空白）得到的。
   `pdf_page_*` 是 PDF 的實體頁序，`printed_page_*` 是頁尾印的頁碼。
4. 交叉檢查：每筆摘錄每 12 個字切一段，看能不能在對應 PDF 頁找到。
   88 筆的比例都 ≥ 0.9。沒到 1.0 的抽查過，都是表格夾排或跨頁斷行，讓抽出的字順序不同。
5. `amounts` 是用正規表示式從標題和摘錄抓出來的原文金額和比率。
   原文寫「餘」表示尾數已捨去，所以 `value_yuan_floor` 只是下限。
6. `risk_or_importance_verbatim` 直接用審計部的意見標題原文，不另外評等。

重跑方式（需要 poppler-utils 和 python-docx，Word.zip 解壓到 /tmp/w/{covid,fi5,v1,v2}）：

```
python3 data/national-audit/baseline/tools/extract_findings.py /tmp/w
python3 data/national-audit/baseline/tools/verify_and_build.py
python3 data/national-audit/baseline/tools/numbers_check.py
```

## 先前 GPT 數字的核對（numbers_check.json）

| 項目 | GPT 初步數字 | 報告原文 | 結果 |
|---|---|---|---|
| 疫後 歲出 | 約 3,663 億元 | 合計決算審定數為 3,663 億 8,945 萬餘元（前言－1、甲－1；乙表 366,389,452,897 元） | CONFIRMED（但是 112–114 三年合計，而且含應付保留 78 億 3,364 萬餘元） |
| 疫後 歲入 | 約 8,177 萬元 | 審定歲入實現數 8,177 萬餘元（乙表 81,773,326 元） | CONFIRMED |
| 前瞻 歲出 | 約 666 億元 | 合計決算審定數為 666 億 4,383 萬餘元（乙表 66,643,833,608 元） | CONFIRMED（第 5 期，114 年度；含應付保留 314 億 6,333 萬餘元，實現數只有 351 億 8,049 萬餘元） |
| 前瞻 差短 | 約 665 億元 | 歲入歲出差短 665 億 5,772 萬餘元（乙表 66,557,721,468 元） | CONFIRMED |
| 財政結構 | 沒有提供 | 歲計賸餘、長期債務、待舉借數、或有給付責任等參考數字列在 numbers_check.json | 都已從原文核對 |

## 限制

- 只收三個方向和上表列的章節，第 2 冊其他主管機關的意見都沒有收。
- 第 3 冊（機密部分）和附屬單位決算審核報告沒有收。
- 機關名稱照原文，可能是簡稱（例如衛福部、數發部、國科會），沒有統一成正式全名。
- NAO-114-CFS-007 的標題落在表格夾排的頁面，找不到標題頁碼（`pdf_page_heading` 是 null），
  但建議句的頁碼（丙－111，PDF 第 166 頁）已經確認。
- 兩個來源網站都有 Incapsula 防護，curl 會被擋，所以是用無頭瀏覽器取得的。
- 本資料不含審計部 AI（SafeGPT 等）的任何輸出。
