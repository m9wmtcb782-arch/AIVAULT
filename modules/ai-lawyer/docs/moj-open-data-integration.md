# 法務部全國法規資料庫介接與官方即時核對路徑

狀態：官方資料集、兩個官方網站的更新政策及搜尋結果欄位已查核；批次下載位元組未取得，HTML 原始 DOM 尚未擷取。最後核對：2026-12-31。

## 1. 批次資料集（離線知識庫）

### 中文法律
- 官方資料集：https://data.gov.tw/dataset/18289
- 資源標籤：ZIP、XML；法律 XML 資源：https://sendlaw.moj.gov.tw/PublicData/GetFile.ashx?AuData=CF&DType=RAW_XML
- 免費、政府資料開放授權條款第 1 版；資料集標示每月更新。
- 欄位摘要包含法規名稱、法規網址、最新異動日期、生效日期、生效內容、廢止註記、沿革、編章節及條文。

### 中文命令
- 官方資料集：https://data.gov.tw/dataset/18290
- 官方資源標籤：ZIP；下載連結：https://sendlaw.moj.gov.tw/PublicData/GetFile.ashx?AuData=CM&DType=XML
- 免費、政府資料開放授權條款第 1 版；資料集標示每月更新。
- 法務部正式回覆確認命令資料檔包含施行細則；法律與命令必須分開保存。
- URL 參數 DType=XML 不足以證明回應本體格式；下載失敗，格式及 schema 仍未驗證。

## 2. 兩個不同的官方查詢網站：更新頻率不可混用

### 全國法規資料庫單部法規頁面
- 網址：https://law.moj.gov.tw/
- 範例：民法 https://law.moj.gov.tw/LawClass/LawAll.aspx?pcode=B0000001
- 範例：刑法 https://law.moj.gov.tw/LawClass/LawAll.aspx?pcode=C0000001
- 官方頁面可見法規名稱、修正日期、生效狀態、法規類別、所有條文、沿革、立法歷程等欄位。
- 該網站說明每週五定期更新；當週發布法律及命令完成整編後於下週五上線。
- 搜尋索引中的法規頁也可能標示「法規整編資料截止日」，應逐筆記錄，不能只依網站更新週期推定資料新舊。

### 法務部綜合查詢
- 網址：https://mojlaw.moj.gov.tw/lawquery.aspx
- 可查法規、行政函釋、法規諮詢意見、法律問題座談、聲明異議決定書、憲法法庭判決、大法官解釋及判例。
- 此網站頁尾標示「雙週五定期更新」及「法規整編資料截止日」。
- 這是另一個網域及查詢系統，不得把雙週五頻率套用到 law.moj.gov.tw，也不得把 law.moj.gov.tw 每週五政策套用到本系統。

### 暗星的來源新鮮度欄位
每次官方頁面檢索應分別保存：
1. source_id / source_url
2. retrieved_at（實際擷取時間）
3. source_cutoff_date（官方頁面明示整編截止日；未顯示則 null）
4. amendment_date（個別法規修正日期）
5. effective_status（個別條文或整部法規的生效狀態）
6. source_update_policy（該來源自己的更新週期）

若官方截止日缺漏或明顯落後，不可只依網站更新週期宣稱最新；回答應標記資料截止日及需再核對官方公布資料。

## 3. API 候選端點（不啟用）

第三方開源專案提及全國法規資料庫 JSON API 路徑候選：
- https://law.moj.gov.tw/api/Ch/Law/JSON
- https://law.moj.gov.tw/api/Ch/Order/JSON

尚未取得法務部對中文端點的正式規格、認證方式、速率限制、欄位 schema 或服務條款確認。因此只列為待驗證候選，不會讓暗星後端直接呼叫，也不視為已獲官方確認的 API 合約。第三方參考：https://github.com/kong0107/mojLawSplit

## 4. 批次下載及頁面解析驗證

本環境未能取得法律 XML/ZIP 與命令資料檔位元組。全國法規資料庫單法規頁可由搜尋索引看到結構化文字，但原始 HTML/DOM 未能從此環境直接開啟。因此 MIME type、Content-Disposition、壓縮方式、XML root、namespace、encoding、DOM selector、資料筆數及版本範圍均 NOT VERIFIED。不得依搜尋摘要或第三方程式碼猜測 parser。

## 5. 版本與引用政策

- 記錄來源、擷取時間、來源截止日及 SHA-256（取得原始位元組後）。
- 法律與命令分開保存。
- 條文版本不可覆蓋；依官方生效日期及沿革建立版本區間。
- 未生效條文不可當作現行法；已廢止法規僅供歷史查詢。
- 批次索引不能保證即時；個案答覆應核對官方頁面與適用日期。
- 若無法確認適用版本，明確標記版本不確定，不可宣稱為最新現行法。

## 6. 尚未完成

- 批次資料檔下載與真實 schema：BLOCKED / NOT VERIFIED。
- 中文 JSON API 契約：NOT VERIFIED，不啟用。
- 官方頁面 HTML 擷取及 parser：NOT IMPLEMENTED。
- 法律全文匯入、版本追蹤、判決檢索、Supabase migration：NOT IMPLEMENTED。
- 本輪沒有資料庫寫入、RLS 變更、Secrets 變更、部署或第二基地操作。
