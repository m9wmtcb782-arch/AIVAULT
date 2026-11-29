# National Audit Public Dataset Repository

第一基地公開審計／財稅資料倉儲。本檔為 `#98`（main，原 `feat/tianheng-audit-blind-sim` 開發輸入）與 `#99`（`feat/national-audit-datasets`）合併後的說明。合併政策：聯集雙方條目與檔案，不丟任何一方的原始檔、解析檔或 SHA-256。五份「各級政府總決算修正及審定數額彙總」PDF 經核對位元組與 SHA-256 相同。

- `raw/`：官方原始檔，唯讀，不可改寫。
- `parsed/`：解析後的 JSON／摘錄，與原始檔分開存放。`#99` 提供 11 份符合 `parsed-record.schema` 的標準列（共 5,748 列，含 114 中央總決算審定簡表、北市、新北、疫後韌性特別決算、NAO 110–114 彙總 ODS、歲入繳庫／歲出剔除）；`#98` 另保留 PDF 解析的彙總寬表、公務統計 PDF 摘錄，以及財政部 16910、主計總處 177589 開放資料。
- `manifest.json`：每筆資料的名稱、機關、官方網址、期間、下載時間、原始檔名、格式、SHA-256、分類、是否可解析、是否已模擬、版本。合併後同時保留雙方欄位別名（如 `official_url`／`url`、`original_filename`／`filename`、`bytes`／`size_bytes`、`period`／`year`）。
- `reports/`：雙盲模擬產生的 PDF 報告（main／#98 開發產物）。正式產生器見倉庫根目錄 `tools/tianheng-report/generate_report.py`（讀取 `docs/tianheng-audit/run-result.schema.json`）。
- `baseline/`：官方審核意見基準檔契約目錄（由 `feat/audit-findings-baseline` 放置 `findings.json`；目錄內不得虛構基準）。
- `source-status.json`、`fetch-log.json`：雙方下載／攔截紀錄，一併保留。
- 大檔案不寫入 Postgres。`national_audit_public_datasets` 的 migration 只作為檔案提交，不在正式環境執行。

---

## 來自 feat/national-audit-datasets（#99）的說明

所有數字都來自實際下載的官方原始檔；官方表沒有的欄位一律 `null`，不推估、不補值。

- `raw/`：官方原始檔（ODS、PDF、Word zip），未修改。最大單檔 33.8 MB（< 50 MB，未用 LFS）。
- `parsed/*.json`：`tianheng-official-parsed-dataset-v1` 容器，`records[]` 符合天衡分支
  `docs/tianheng-audit/parsed-record.schema.json`（fiscal_year、agency、account、budget、final_realized、audited、audit_adjustment、source_sha256）。
- `parsed/all_records.csv`：所有標準列合併（5748 列）。
- `parsed/statistics/`：公務統計件數（非金額）長格式，不屬標準金額列。
- `manifest.json`：每個來源的名稱、機關、網址、年度、下載時間（Asia/Taipei）、檔名、格式、大小、SHA-256、分類、解析狀態、版本；`blocked_sources` 記錄無法取得的來源與 HTTP 狀態。
- `fetch-log.json`：每次下載的 HTTP 狀態與雜湊。

## 取得方式

`audit.gov.tw` 與 `auditreport.audit.gov.tw` 前有 Imperva/Incapsula，純 curl 只拿到 212 bytes 的 JS 檢查頁。
`scripts/national-audit/fetch_sources.py` 以一般 Chrome 開啟官方列表頁，再於同頁以 `fetch()` 下載，等同使用者在瀏覽器點擊下載；
**沒有出現驗證碼，也未做任何驗證碼繞過**。若回應仍是 Incapsula 頁即記為 BLOCKED。

## 欄位對應

| 來源 | budget | final_realized | audited | audit_adjustment |
| --- | --- | --- | --- | --- |
| 各級政府總決算修正及審定數額彙總表 ODS（110–114） | null（表無此欄） | 決算數 | 決算審定數 | 修正增(減)列淨額 |
| 決算修正歲入／歲出通知繳庫數 ODS（114） | null | null | null | 合計（官方正值）＋ `adjustment_breakdown` |
| 中央各類決算審定(簡)表、臺北市／新北市參考資料、特別決算 Word | 預算數 | 決算數「合計」 | 決算審定數「合計」 | 「審定數與決算數比較增減－金額」，表無此欄則 null |

Word 表格中 `－` 是官方的「無／零」記號，解析為 0；空白儲存格為 null。
完整性檢核：凡同列有決算、審定、修正三欄者，檢查「審定＝決算＋修正」，結果寫在 manifest 的 `integrity_check`（目前全部符合，0 不符）。
交叉核對：114 年度中央政府歲出審計修正 −837,493,195 元，在彙總表 ODS、Word 簡表 120100、歲出剔除減列 ODS（837,493,195）三處一致；歲入 +1,947,955,633 元在彙總表與歲入繳庫 ODS 一致。

## 來源清單

| ID | 分類 | 年度 | bytes | SHA-256 | 解析 | 列數 |
| --- | --- | --- | --- | --- | --- | --- |
| AUDITREPORT-114-CENTRAL-SIMPLE-TABLES | central_final_accounts | 114 | 2935241 | `a6fcbafa1ff6983d77c4d956928e153bc0bf969d74037b3e6747bcf5fd18e9da` | ok | 2725 |
| AUDITREPORT-114-TAIPEI-REF-GENERAL | local_final_accounts | 114 | 1103765 | `09802514c0362e69d0b178f270c43663d07461605e0d7ec2398ccd29bacc607a` | ok | 1368 |
| AUDITREPORT-114-NEWTAIPEI-REF-GENERAL | local_final_accounts | 114 | 1327116 | `32a217ffe4b618439a1578b8887fdc6697a653f7d3b2601da74ee91cd32b80fd` | ok | 1193 |
| AUDITREPORT-114-KAOHSIUNG-REF-GENERAL-PDF | local_final_accounts | 114 | 2646489 | `d2bbd42a15d894441bde9be732dbad7452a2b8107732469a0758a1826cac9234` | text_verified | 0 |
| AUDITREPORT-114-CENTRAL-VOL1-PDF | audit_reports | 114 | 19599482 | `167d41aa22f5bf190b83f91115530c42d8c5e2fee23f07e36e554c2f6cf2ffaf` | text_verified | 0 |
| NAO-114-FINAL-AUDIT-SUMMARY-ODS | audit_statistics | 114 | 24591 | `bb16656a843e626977cff8c3ae05199205f455ee241129b75c5354f24ad18d50` | ok | 81 |
| NAO-113-FINAL-AUDIT-SUMMARY-ODS | audit_statistics | 113 | 24783 | `7a0bd9a182928efe7d58e8000d85b6eec8a6aa010ecd7fd3f002567deb0491fb` | ok | 81 |
| NAO-112-FINAL-AUDIT-SUMMARY-ODS | audit_statistics | 112 | 25372 | `413296bb2eb71068ad3c59b3d1aaf56bed9d911c7925724c7a83f5acf44661a7` | ok | 81 |
| NAO-111-FINAL-AUDIT-SUMMARY-ODS | audit_statistics | 111 | 13545 | `6848b8b17571fdb234392dca8f0a98bef01204eacf69da5b2a5bcb3b4c722fe0` | ok | 81 |
| NAO-110-FINAL-AUDIT-SUMMARY-ODS | audit_statistics | 110 | 15227 | `67f80fbd823fdab487fd0d473a979f5d2b0c6ac9ef5b967920493c9ec384c4b8` | ok | 81 |
| NAO-114-FINAL-AUDIT-SUMMARY | audit_statistics | 114 | 139330 | `ac80d0344d5843152ab66721919a1a14e6b02cc6262d8a7a5e68461a39398f95` | text_verified | 0 |
| NAO-113-FINAL-AUDIT-SUMMARY | audit_statistics | 113 | 85303 | `4db4aa1239aaab304a59fcee218c37d027b519af8025357734b77a859791df41` | text_verified | 0 |
| NAO-112-FINAL-AUDIT-SUMMARY | audit_statistics | 112 | 84202 | `e7e1f6655044312d3e4922dba50bdebf81ec23102d947ad63ec2d09fb5c81cd2` | text_verified | 0 |
| NAO-111-FINAL-AUDIT-SUMMARY | audit_statistics | 111 | 97076 | `9c5adbbc728c77ee4e41a1500fd6bcd0c2651bbb45c2b7519904ee951ddd1c4c` | text_verified | 0 |
| NAO-110-FINAL-AUDIT-SUMMARY | audit_statistics | 110 | 98026 | `330b78db719f138caa472a640491a90a00948e48da8123b3e356b5ed1de341ab` | text_verified | 0 |
| NAO-114-GENERAL-AUDIT-WORK-ODS | audit_statistics | 114 | 54270 | `4697717cca059c88217433be322e133a1320a6993fd81312204b75cebb89833f` | ok | 5525 |
| NAO-114-FINAL-REVENUE-ADJUSTMENT-ODS | audit_statistics | 114 | 23334 | `46f1cf863354fdc29cbc21a9c64fcaac6c04643cdd2ab92834ce2b5f526a20f2` | ok | 24 |
| NAO-114-FINAL-EXPENDITURE-CUT-ODS | audit_statistics | 114 | 23428 | `139945b89f1eaee30bfc2b40399e226ff8dd3299679bffa9e14889123ccfea0f` | ok | 24 |
| NAO-115-11-SPECIAL-AUDIT | historical_audit_findings | 115 | 1777285 | `b68986fe4a3bbdd92c2b29baad5ff0493d942b1e87ce384e109fa495f71a7294` | text_verified | 0 |
| NAO-115-03-SPECIAL-AUDIT | historical_audit_findings | 115 | 1702380 | `1e46929dc3b7a2e225aa230f4c0fdcfa1a6a85109c7d883fdd37ed1fbb503082` | text_verified | 0 |
| NAO-114-ANNUAL-AUDIT-YEARBOOK | audit_reports | 114 | 33786500 | `86fed4e0dad08aeb6bcf49cd89ebb86317057c5c7061f83ac8d9a77a8a5d019a` | text_verified | 0 |
| NAO-114-ACCOUNTING-REPORT | audit_reports | 114 | 793061 | `17aab2abd101eb332221ffdc49632eeee111df38e803b1a99d0ab3d3c6d1a725` | text_verified | 0 |
| AUDITREPORT-SPECIAL-RESILIENCE-WORD | special_budget | 114 | 1686802 | `c59c4fe90f185637e6ef44577c54eccb5dee88f4e0bd17eac66f85a98ca22c35` | ok | 9 |

## 重跑

```bash
pip install playwright pandas odfpy python-docx jsonschema
python3 scripts/national-audit/fetch_sources.py      # 下載（需本機 Chrome）
python3 scripts/national-audit/parse_all.py          # 解析並寫 manifest
python3 scripts/national-audit/validate.py /path/to/tianheng-audit-schemas   # 用天衡分支 schema 驗證
```


---

## 來自 main（#98）且本合併予以保留的開發輸入

除上表 `#99` 已列來源外，main／#98 另有下列檔案（SHA-256 見 `manifest.json` 對應條目），合併時未刪除：

- 以官方 PDF 解析的 110–114 年「各級政府總決算修正及審定數額彙總」JSON（與 `#99` 同指紋 PDF；`#99` 另提供同表 ODS 標準列）。
- 公務統計 PDF 及其摘錄：賦稅捐費依法補徵退還稅款、決算修正歲入通知繳庫數、決算修正歲出通知繳庫數、監督政府預算數、財務績效性審計結果、普通公務審計工作概況。
- 110 年中央政府總決算審核報告第 1 冊 PDF 與前言摘錄。
- 財政部開放資料 16910、主計總處 177589 歲入歲出簡明比較分析表。
- `reports/` 內既有雙盲模擬報告與 `source-status.json`。


## MOF-TAX-MONTHLY-I2401（2026-11-29 新增）
財政部統計資料庫 i2401「整體實徵淨額－按稅目別分（會計年度別）」按月（民國 90/1–115/10）。官方網址見 manifest；列檔 `parsed/MOF-TAX-MONTHLY-I2401.rows.json`；提案 SQL `sql/MOF-TAX-MONTHLY-I2401.upsert.sql` 與提案 migration `supabase/migrations/20261129180000_national_audit_tax_monthly.sql`（未在正式資料庫執行）。官方沒有結構化按月預算數。

### 每週自動抓取（草稿，合併後才會跑）

- `scripts/national-audit/fetch_mof_stats.py`：只接受財政部統計資料庫官方網址（`https://web02.mof.gov.tw/njswww/webMain.aspx?`），抓 16910 年度表與 i2401 按月表；檢查 CSV 表頭；**SHA-256 有變才**覆寫 raw、更新 manifest 與抓取紀錄，並重跑 `parse_tax_monthly.mjs`（列檔＋提案 upsert SQL，只寫檔）。沒變就不動任何檔案。
- `scripts/national-audit/validate_tax_monthly.mjs`：核對原始檔與列檔 SHA-256、筆數、官方網址，以及每年 12 個月加總等於 16910 實徵淨額（目前 575 個稅目×年度、0 錯誤）。
- 兩者已加入 `.github/workflows/national-audit-refresh.yml`（不是新的部署工作流程；Pages 部署仍只有 `pages.yml`）。
- 資料庫目前沒有 `national_audit_tax_monthly` 表（提案 migration 尚未套用）；網頁的按月排序區會說明並改讀倉庫解析檔。
