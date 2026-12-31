# 法務部全國法規資料庫開放資料介接

狀態：官方來源與資料集 metadata 已核實；XML 下載內容／schema 尚未驗證；尚未開始資料匯入。

## 官方資料集

### 中文法律
- 官方資料集：https://data.gov.tw/dataset/18289
- 官方下載：https://sendlaw.moj.gov.tw/PublicData/GetFile.ashx?AuData=CF&DType=XML
- 提供機關：法務部資訊處
- 格式：XML
- 費用：免費
- 授權：政府資料開放授權條款第 1 版
- 平台更新頻率：每月
- 欄位：法規名稱、法規網址、最新異動日期、生效日期、生效內容、廢止註記、沿革、編章節、條文等。

### 中文命令
- 官方資料集：https://data.gov.tw/dataset/18290
- 官方下載：https://sendlaw.moj.gov.tw/PublicData/GetFile.ashx?AuData=CM&DType=XML
- 提供機關：法務部資訊處
- 格式：XML
- 費用：免費
- 授權：政府資料開放授權條款第 1 版
- 平台更新頻率：每月
- 欄位：法規名稱、法規網址、最新異動日期、生效日期、生效內容、廢止註記、沿革、條號、條文內容等。

## 重要更新限制

法務部全國法規資料庫線上查詢頁另標示資料雙週五更新；政府資料開放平台兩個下載資料集的更新頻率則標示每月。因此：
- 下載 XML 不得標示為即時法規。
- 匯入後必須記錄下載時間、來源資料集、版本／異動日期及內容 hash。
- 回答個案前應連回官方法規頁面，核對最新異動、生效日期、生效內容與廢止狀態。
- 若官方線上版本較新或下載檔無法確認版本，必須標示「下載資料可能落後，請以官方現行頁面核對」，不能輸出確定的現行法結論。

## 分層原則

法律與命令分開保存、分開索引。不得只因同一資料庫就將法律與施行細則／行政命令混為同一位階。
建議標準化欄位：
- source_id、jurisdiction、instrument_level、law_name、pcode（若官方資料提供）
- article_number、article_text、chapter_path
- latest_amendment_date、effective_date、effective_content、repealed
- official_url、source_dataset_url、retrieved_at、content_hash、license、attribution

## 尚未核實
- XML 下載端點本次可從官方資料集連結定位，但工具無法成功下載內容。
- XML 實際 root node、namespace、encoding、條文節點結構及附件格式：NOT VERIFIED。
- 檔案大小、壓縮方式、是否含歷史版本：NOT VERIFIED。
- API Swagger 文件無法由本次工具讀取完整內容；不以第三方程式碼推定 API 契約。
- 本階段尚未下載、解析、寫入 Supabase 或建立索引。

## 授權與標示
政府資料開放平台標示兩個資料集免費，授權為政府資料開放授權條款第 1 版。使用衍生資料時應保留來源標示：「全國法規資料庫，法務部」，並遵守該授權條款及資料集頁面下載規範。

## 下一階段必要工作
1. 取得並檢查 XML 實際樣本，確認 schema、編碼、大小與條文欄位。
2. 以離線 parser 測試完整資料集，不在使用者請求時下載整包。
3. 建立法律／命令分層的可重複匯入流程及內容 hash 去重。
4. 匯入前先設計最小權限 RLS 與資料來源授權欄位；不關閉既有 RLS。
5. 驗證現行法規版本、歷史版本及施行日期，建立可追溯引用。
6. 完成資料品質檢查後才考慮連接暗星法律檢索閘道。

本文件與 registry 只登錄官方來源 metadata，不進行網路下載、資料庫寫入或正式部署。
