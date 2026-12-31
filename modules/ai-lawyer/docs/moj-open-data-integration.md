# 法務部全國法規資料庫介接與官方即時核對路徑

狀態：官方資料集及官方網站政策已查核；批次下載位元組仍未取得。官方單部法規頁面可作為核對來源，但本專案尚未實作 HTML 擷取或 parser。最後核對：2026-12-31。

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

## 2. 官方網站單部法規頁面（新增核對路徑）

官方入口：https://law.moj.gov.tw/

官方頁面範例：
- 民法（PCode B0000001）：https://law.moj.gov.tw/LawClass/LawAll.aspx?pcode=B0000001
- 中華民國刑法（PCode C0000001）：https://law.moj.gov.tw/LawClass/LawAll.aspx?pcode=C0000001

官方網站說明：全國法規資料庫每週五定期更新；當週發布的法律、命令資料，完成法規整編後於下週五更新上線。這與政府資料開放平台批次資料集標示的每月更新頻率不同。實務上應採雙層來源策略：
1. 離線批次資料集供知識庫全文檢索。
2. 個案回答時，以官方單部法規頁面核對最新修正、生效狀態、沿革與條文。
3. 若官方頁面和離線索引版本不同，以官方主管機關公布文字及適用日期為準，並在回答中揭露差異。

目前程式只提供固定官方主機的 PCode URL builder；未擷取頁面、未解析 HTML、未寫入資料庫。PCode 僅接受 4–16 位英數字，避免任意 URL 注入。

## 3. API 候選端點（不啟用）

第三方開源專案提及全國法規資料庫 JSON API 路徑候選：
- https://law.moj.gov.tw/api/Ch/Law/JSON
- https://law.moj.gov.tw/api/Ch/Order/JSON

此路徑目前無法由本環境直接開啟，且尚未取得法務部對中文端點的正式規格、認證方式、速率限制、欄位 schema 或服務條款確認。因此只列為待驗證候選，不會讓暗星後端直接呼叫，也不視為已獲官方確認的 API 合約。第三方參考：https://github.com/kong0107/mojLawSplit

## 4. 批次下載驗證結果

本環境未能取得法律 XML/ZIP 與命令資料檔的檔案位元組。故 MIME type、Content-Disposition、壓縮方式、XML root、namespace、encoding、附件結構、資料筆數與版本範圍均 NOT VERIFIED。不得依欄位摘要或第三方程式碼猜測官方 schema。

## 5. 版本與引用政策

- 記錄來源、擷取時間、來源資料集異動資訊及 SHA-256。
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
- 本次沒有資料庫寫入、RLS 變更、Secrets 變更、部署或第二基地操作。
