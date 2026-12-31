# 法務部全國法規資料庫開放資料介接

狀態：官方資料集頁面、資源標籤、資源連結及欄位摘要已核實；實際下載在本環境失敗。XML／ZIP 位元組、schema、編碼及匯入均未驗證／未實作。最後核對：2026-12-31。

## 官方資料集與實際資源標籤

### 中文法律
- 官方資料集：https://data.gov.tw/dataset/18289
- 官方頁面資源標籤：ZIP、XML。
- XML 資源連結：https://sendlaw.moj.gov.tw/PublicData/GetFile.ashx?AuData=CF&DType=RAW_XML
- 提供機關：法務部資訊處；免費；政府資料開放授權條款第 1 版；每月更新。
- 欄位摘要：法規性質、名稱、網址、類別、最新異動日期、生效日期、生效內容、廢止註記、附件、沿革、前言、編章節、條文。
- 官方資料集詳細頁的詮釋資料更新時間顯示 2026-06-05；這是詮釋資料時間，不等同資料檔內每筆法規的更新日期。

### 中文命令
- 官方資料集：https://data.gov.tw/dataset/18290
- 官方詳細頁目前只列出 ZIP 資源標籤。
- 資源連結：https://sendlaw.moj.gov.tw/PublicData/GetFile.ashx?AuData=CM&DType=XML
- 注意：官方頁面顯示 ZIP 標籤，但 URL 參數為 DType=XML；因下載未成功，不能僅憑 URL 參數判定實際回應格式。
- 提供機關：法務部資訊處；免費；政府資料開放授權條款第 1 版；每月更新。
- 欄位摘要：法規性質、名稱、網址、類別、最新異動日期、生效日期、生效內容、廢止註記、附件、沿革、前言、條號、條文內容。
- **官方詮釋資料時間存在差異**：詳細頁顯示 2025-09-08；搜尋索引結果顯示 2026-12-01。未取得資料檔前，不以任一時間推定檔案內容日期，標記 METADATA_DATE_CONFLICT。

## 法律與命令的涵蓋範圍

法務部在資料集正式回覆中說明：法律資料檔提供法規位階為「法律」的規範；施行細則等屬於「命令」的規範，應從中文法規_命令資料檔取得。因此知識庫必須同時匯入兩個資料集，並保留 instrument_level，不能只載入法律資料集。

官方資料集頁面：
- 法律：https://data.gov.tw/dataset/18289
- 命令：https://data.gov.tw/dataset/18290
- 法務部正式回覆確認命令資料檔已包含施行細則：https://data.gov.tw/suggests/137041

## 本次下載驗證結果

已再次核對兩個官方資料集頁面及資源連結。瀏覽器工具無法開啟 sendlaw.moj.gov.tw 資源；執行環境對法律 XML、法律 ZIP 及命令下載端點的下載亦失敗，未取得任何檔案位元組。
因此以下項目全部仍未驗證：
- 實際回應 MIME type、Content-Disposition、檔案大小及壓縮方式。
- XML root node、namespace、encoding、條文節點、附件結構。
- 法律／命令資料集的資料筆數、歷史版本範圍與資料完整性。
- 命令資料集實際資料檔更新日期（官方頁面詮釋資料時間有衝突）。

**不得依欄位摘要、URL 參數或第三方程式碼臆測 schema；parser 暫不實作。**

## 更新及版本風險

政府資料開放平台將資料集更新頻率標示為每月；不能視為即時法規。
- 匯入後記錄來源資料集、下載時間、資料集版本／異動日期及內容 hash。
- 法律與命令分開保存、分開索引。
- 回答個案前核對官方法規頁面之最新異動、生效日期、生效內容及廢止狀態。
- 若無法確認資料版本，必須提示可能落後，不得宣稱是最新現行法。

## 建議標準化欄位

- source_id、jurisdiction、instrument_level、law_name、source_key（僅當來源實際提供）
- article_number、article_text、chapter_path
- latest_amendment_date、effective_date、effective_content、repealed
- official_url、source_dataset_url、retrieved_at、content_hash、license、attribution

## 授權與標示

兩資料集頁面均標示免費及政府資料開放授權條款第 1 版。使用衍生資料時保留「全國法規資料庫，法務部」來源標示，並遵守授權條款及法務部資料開放宣告。

## 下一階段

1. 取得官方檔案位元組及 HTTP headers（若官方下載端點持續不可達，需確認法務部提供的替代取得方式）。
2. 驗證 ZIP/XML 真實格式、schema、編碼與資料量。
3. 建立離線 parser、法律／命令分層、內容 hash 去重及版本追蹤。
4. 建立資料品質檢查及可追溯引用。
5. 再評估匯入及接入獨立暗星法律檢索閘道。

本登錄不進行成功下載、資料庫寫入或正式部署。
