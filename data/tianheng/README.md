# 天衡 125 項國家財政審計指標（indicators-125.json）

- `tianheng-125-indicators.source.md`：使用者 2026-12-01 提供的正式清單原文（8 組；第 1–7 組各 15 項、第 8 組 20 項，共 125 項）。代碼與名稱逐字照錄，不使用、不混入舊 94 項清單。
- `indicators-125.json`：每項包含 `code`、`name`、`group`、`status`、`source`、`repo_evidence`、`notes`。由 `scripts/tianheng/build_indicators_125.py` 產生；清單數量不符 15×7+20 時腳本直接停止，不自動修正。
- `source-verification-2026-12-01.json`：來源即時驗證紀錄（台北時間）。

## 狀態定義（保守）

| 狀態 | 意義 |
| --- | --- |
| CONNECTED | 倉庫已入庫經即時驗證的官方來源，且直接涵蓋該指標（目前多為 114 年度單一年度）。 |
| PARTIAL | 官方來源已即時驗證存在，但未入庫；或已入庫部分只涵蓋指標一部分。 |
| NOT_CONNECTED | 沒有經驗證並接上的來源。不推估、不硬編碼。 |

`source` 只列即時驗證過的官方網址或 data.gov.tw 資料集編號；`NOT_CONNECTED` 一律為 `null`。`repo_evidence` 指向倉庫內實際資料列（`data/national-audit/parsed/AUDITREPORT-114-CENTRAL-SIMPLE-TABLES.json`）或審核意見（`data/national-audit/baseline/findings.json` 的 `subject_key`），測試會逐一核對其存在。

## 範圍與限制

- 第 1–4 組由本 agent 研究；第 5–8 組以 Triangle 的 `sources-groups-5-8.md` 為線索，本 agent 逐一即時重驗後，依本檔規則重新分級（「CONNECTED-capable」但倉庫未入庫者最多 PARTIAL）。
- 驗證規則：官方頁面須載入且標題相符；data.gov.tw 須 API 成功**且**第一個資源檔實際取得（HTTP 200 資料，或 headless Chrome 開始下載）。只有詮釋資料、檔案被 Cloudflare／WAF 擋、TLS 中斷者記為 METADATA_ONLY／BLOCKED，不列為來源。第二輪也用此規則重查第 1–4 組，39392、45501、41568、172023、158101 因此移除，03-07 降為 NOT_CONNECTED。
- 審計部網站前有 Incapsula，curl 只拿到 JS 檢查頁；以 headless Chrome 一般載入驗證，未繞過驗證碼。
- 環境部開放資料網址含 data.gov.tw 公開的 api_key 參數，驗證紀錄中已遮蔽，未儲存。
- 「審核意見」作為證據時只代表審計部對該主題有查核發現，不是完整指標數據，故多標 PARTIAL；不作違法或舞弊結論。
- CONNECTED 項目多為 114 年度單一年度（各縣市歲入歲出為 110–114 年度）。

## 測試

```bash
node --test tests/tianheng-indicators-125.test.mjs
```
