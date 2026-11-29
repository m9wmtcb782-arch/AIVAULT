# 測試夾具說明

`real/` 目錄內的 CSV 與 XML 是 2026-11-29（Asia/Taipei）自官方網址實際下載的開放資料快照，附 SHA-256 與來源中繼資料。這些是通道 A 的真實公開資料。

`nao-ai-results.test-fixture.json` **不是**審計部 AI 的真實輸出，也不是審計成果。它只是為了驗證比對引擎而製作的測試夾具（`origin: TEST_FIXTURE`）。審計部 AI 模擬結果目前沒有公開或可取得的管道，不得把此檔當成審計部結論。

若未來經授權取得審計部 AI 匯出，應使用相同 JSON 格式，並將 `origin` 設為 `AUTHORIZED_EXPORT`，不得覆寫本測試夾具來冒充正式結果。
