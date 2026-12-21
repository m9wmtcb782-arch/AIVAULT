# 天衡全球官方資料後端 v1

## 範圍
- 專案：第一基地 AIVAULT / Supabase `clcddygkaaqqtsbswgdf`。
- 新增獨立 Edge Function：`tianheng-official-data`。
- 不覆寫既有 `tianheng-global-economic-ai`，不修改既有 AI Gateway、12 個數值模組、暗星、曙光或協作池。
- 不新增資料表、不執行 SQL、不修改 RLS、不新增 GitHub Actions workflow。
- 不呼叫任何生成式模型，不使用付費 API，不存放金鑰。

## v1 已實作功能
1. `GET ?action=sources`：回傳官方資料來源目錄。
2. `POST ?action=worldbank-indicator`：透過 World Bank 官方公開 Indicator API 查詢國家／指標／年度資料。
3. JWT 驗證維持啟用；CORS 僅允許第一基地 GitHub Pages 網域。
4. 固定上游網域，限制國家碼、指標碼、年份跨度、每頁筆數及上游逾時，避免任意 URL 代理。
5. 回傳來源網址、機關、資料集／指標、國家、觀測期間、單位、取得時間及授權待確認狀態。

## 資料來源狀態
- World Bank：v1 唯一已接入的即時資料連接器。
- IMF、OECD、UNSD、BIS、Eurostat、SEC EDGAR、台灣主計總處、央行、財政部、經濟部：先列入來源目錄，尚未完成各資料集 API 接入。
- 所有來源授權均須按資料集確認；目錄收錄不代表資料可無限制再利用。

## 明確限制
- v1 是即時代理查詢，不是歷史資料倉儲；`persistence=NOT_CONFIGURED`。
- 不會宣稱已取得全球所有官方資料。
- 不把資料庫寫入、排程同步或 24 引擎模型呼叫偽裝成已完成。
- 後續若要保存歷史版本，須另行設計資料表、RLS、容量與回滾方案，並先確認 Supabase 用量／費用。

## 驗收與回滾
- 部署後以已登入使用者 JWT 測試來源目錄及 World Bank 指標查詢。
- 回滾：將新 Edge Function `tianheng-official-data` 刪除或部署前一版；v1 不改動既有函式及資料庫，因此不需要資料庫回滾。
- 目前自動測試狀態：REQUIRES TEST。
