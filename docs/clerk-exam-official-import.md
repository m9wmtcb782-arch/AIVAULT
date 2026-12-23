# 司法書記官 110–115 年官方題庫匯入

## 資料來源
- 考選部考畢試題查詢平台：https://wwwq.moex.gov.tw/exam/wFrmExamQandASearch.aspx
- 考選部政府資料開放資料集（101 年起；每日更新；免費；政府資料開放授權條款第 1 版）：https://data.gov.tw/dataset/170565
- CSV 資源網址：https://wwwc.moex.gov.tw/main/Exam/wHandExamQandA_CSV.ashx

## 階段 A：產生官方科目清單（不需 Supabase 金鑰）
在 Python 3.10+ 環境：
```bash
python -m pip install -r requirements-clerk-exam.txt
python scripts/clerk_exam_ingest.py --mode discover
```
輸出 `data/clerk-exams/official-manifest-110-115.json`。清單只保留 110–115 年、三等/四等、類科欄明確包含「法院書記官」的列。考選部資料的「節次」是考試節次，不是科目代碼；匯入器會將其獨立保存在 metadata，subject_code 暫標示 NOT_LISTED，避免錯置。應先人工核對每年等別、節次與科目，再進入下載。

產生清單後可先執行不需金鑰的結構驗證，確認年度/等別筆數、科目集合、缺少答案連結筆數及重複試題網址：
```bash
python scripts/clerk_exam_ingest.py --mode validate
```
驗證會輸出六年度 × 三、四等共 12 格的覆蓋矩陣；缺少資料的格子會標示 `MANIFEST_VALID_WITH_COVERAGE_GAPS`，必須回到考選部平台確認該年度是否確實有該等別考試，不能自行補造。`MANIFEST_VALID` 只代表清單欄位與官方網域格式檢查通過，不代表 PDF 已下載或題目內容已核驗。同一 PDF 若被多個年度/科目共用，匯入器會保留每筆來源紀錄，但依 SHA-256 只上傳一次實體檔案。

## 110 年官方平台逐科清單（CSV 連線備援）

考選部 110 年司法特考查詢頁可直接核對法院書記官三等 8 科、四等 6 科。本分支另附
`data/clerk-exams/official-manifest-110.json`，共 14 筆官方逐科試題 PDF 連結；其中目前頁面列有 6 筆測驗式標準答案連結，另有 1 筆更正答案連結。清單來源頁：
https://wwwq.moex.gov.tw/exam/wFrmExamQandASearch.aspx?e=110130&y=2021

若官方 CSV 暫時無法連線，可先對這份 110 年清單執行：
```bash
python scripts/clerk_exam_ingest.py --mode validate --manifest data/clerk-exams/official-manifest-110.json
```
這份清單只代表官方查詢頁列出的來源 URL 已逐科登錄，**不代表 PDF 已成功下載、頁數/內容已驗證，也不代表 111–115 年已完成**。完成官方 PDF 下載與人工核對後，才可使用同一 manifest 加上 `--mode ingest --confirm-official-manifest`。若要匯入 110–115 年，仍須取得並核對完整六年度官方清單，不能把 110 年清單冒充六年完整題庫。

匯入器會分開保存 `question`、`answer`、`corrected_answer` 三種文件；更正答案不會覆蓋原始答案，便於保留答案版本及更正沿革。

## 階段 B：原始 PDF 私有保存及逐頁文字擷取
新增 migration `202612230003_clerk_exam_source_identity.sql` 將來源唯一性改為「SHA-256 + 年度 + 等級 + 科目 + 文件類型 + 考試名稱 + 類科 + 節次」。同一份 PDF 可有多筆來源 metadata，且不同類科或節次不會被錯誤合併；Storage 只保存 `clerk-exams/sha256/{SHA256}.pdf` 一份物件。
必須由可信任管理者在本機或安全執行環境設定：
- `SUPABASE_URL`
- `SUPABASE_SERVICE_ROLE_KEY`

兩者只放在環境變數/Secret Manager，絕不可提交 Git、寫入前端或貼到聊天。確認第一基地既有 `aivault-files` bucket 保持 private 後執行：
```bash
python scripts/clerk_exam_ingest.py --mode ingest --confirm-official-manifest
```
只有人工核對清單後才可加上 `--confirm-official-manifest`；可搭配 `--limit 1` 做小量連線測試。腳本會下載 PDF、驗證 PDF magic bytes、計算 SHA-256、上傳至 private bucket、寫入來源 metadata，並將 PDF 每頁文字寫入 `clerk_exam_source_pages`。來源一律標示 `NOT_VERIFIED`。

## 重要限制
- 這個流程只保存官方 PDF 與逐頁抽取文字，**不會自動把頁面切成正式題目、選項或答案**。
- 圖片掃描頁標記 `IMAGE_ONLY / NEEDS_OCR`，不會憑空 OCR 或編造文字。
- 答案 PDF 與試題 PDF 分開保存；答案資料仍不對學生開放。
- 不會自動把任何來源升級成 `VERIFIED`。人工核對官方文件、科目、頁數、文字與 SHA-256 後，才可進行核驗及題目結構化。
- CSV 中沒有答案網址的申論科目仍會保存試題 PDF；標準答案缺失不代表答案已經存在。
- 目前只匯入官方 CSV 中類科欄明確標示「法院書記官」的資料；不會把司法官、檢察事務官等其他類科混入。
- 目前沒有在本 PR 內提供 Service Role Key，也沒有將任何題目 seed 到正式資料庫。

## 驗收
```bash
python -m unittest discover -s tests -p 'test_clerk_exam_ingest.py'
```
執行後需檢查：
0. `source_identity` 必須將同一 hash 的不同年度/等級/科目/文件類型區分；`storage_object_path` 必須只接受 64 位小寫 SHA-256，並以內容 hash 產生固定物件路徑。
1. manifest 年度/等別/科目數與考選部平台一致。
2. 每個 PDF 能開啟且 SHA-256 穩定。
3. Storage object 在 private bucket。
4. source row 的 URL、檔名、大小、hash、年度、等別、科目正確。
5. page row 頁數與 PDF 頁數相同；掃描頁標記 NEEDS_OCR。
6. 所有新來源保持 NOT_VERIFIED，未核驗資料不可出現在學生題庫。
