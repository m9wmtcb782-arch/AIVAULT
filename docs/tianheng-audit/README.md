# 天衡審計模擬契約（給 PDF 產生器與資料倉庫）

本目錄定義第一基地隔離分支 `feat/tianheng-audit-blind-sim` 與資料／PDF 分工（`feat/national-audit-datasets`）之間的介面。

- `parsed-record.schema.json`：官方解析列的標準欄位。
- `parsed-dataset.schema.json`：一份解析檔的容器。
- `run-result.schema.json`：一次雙盲模擬執行結果，供 PDF 產生器讀取。

## 標準解析欄位

每一列都必須能對應到：

| 中文 | 欄位 | 說明 |
| --- | --- | --- |
| 年度 | `fiscal_year` | 民國年字串，例如 `114` |
| 機關 | `agency` | 機關或政府別 |
| 科目 | `account` | 例如 `歲入`、`歲出`、`歲入歲出餘絀` |
| 預算數 | `budget` | 數字；官方表沒有此欄時必須為 `null`，不得填補 |
| 決算實現數 | `final_realized` | 決算數／實現數 |
| 審定數 | `audited` | 審定數 |
| 審計調整數 | `audit_adjustment` | 修正增(減)列淨額 |
| 來源檔 SHA-256 | `source_sha256` | 原始檔雜湊，小寫 64 位十六進位 |

另應保留 `unit`、`official_url`、`official_page`、`original_filename`，方便追溯。

## 下載或解析失敗

失敗來源列入 `failed_sources`，狀態為 `FAILED`，報告與頁面都必須顯示失敗，不得用其他資料集的數字填補。

## 測試模型

沒有審計部 AI 真實結果時，`nao_is_test_fixture` 必須為 `true`。PDF 與頁面須標示「測試模型」，不得寫成雙 AI 比對已完成。

## 資料倉庫分工

官方資料下載、`data/national-audit/raw`、`parsed`、`manifest.json`，以及 `national_audit_public_datasets` 的 migration，由 `feat/national-audit-datasets` 負責。本分支若保留已下載檔案，只作為開發輸入，不取代該資料倉庫。


## 官方審核意見基準

- 檔案路徑（另一分支 `feat/audit-findings-baseline`）：`data/national-audit/baseline/findings.json`
- 契約：`findings-baseline.schema.json`
- 用途：只作為比對階段的基準，用來計算漏查率與誤判率
- 隔離：天衡推理不得讀取此檔。工作階段在 `runTianheng()` 時不得把基準傳入 `reasonTianheng`
- 若檔案不存在、無法解析、或沒有可用正例：漏查率與誤判率必須為 `BLOCKED`，不得填補
- 誤判率另外要求基準含有明確的負例（`anomaly: false`）；只有正例時誤判率仍為 `BLOCKED`
