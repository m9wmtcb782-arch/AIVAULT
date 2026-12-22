# 司法書記官考題匯入階段報告（Phase 1 延伸）

日期：2026-12-23

## 已完成下載（本階段）

### 115 年 司法三等 法院書記官
- 8 份試題 PDF（國文、法學知識與英文、行政法與法院組織法、民法、民事訴訟法、強制執行法、刑法、刑事訴訟法）
- 存放：artifacts/三等書記官考古題/115年/
- 壓縮檔：artifacts/三等書記官_115年考古題.tar.gz

### 114 年 司法四等 法院書記官
- 6 份試題 PDF
- 科目代碼與 SHA-256：
  - 0102_question.pdf (國文): a9a2f55dff99f15209873684369a90f0e7dce708ca8fa3626118be9828bb698b
  - 0204_question.pdf (法學知識與英文): bb2ef9e225f2f627cbb5d556d1cdc183a3f27e1475ee29752fc2bfc5a5b77225
  - 0302_question.pdf (行政法概要): 209d61acd0a71568745eedfbfd0443af7402abcbd07358cdc58c7c6580e9becf
  - 0405_question.pdf (民法概要): f57cbcd55d4dc1e7fa9c0b0c8e6bc0ef264e17d7573531aa513eb093fe41fc89
  - 0408_question.pdf (民事訴訟法概要與刑事訴訟法概要): 04d4361d1bbd0a258255c0fea2ef0374d9d1741623a375abf9c935d4d03abbe9
  - 0504_question.pdf (刑法概要): 372b7e5abb21ffafcfa49c0c0174c247a92fa3260775ff025a16ca406cda2688
- 存放：artifacts/clerk-exam-pdfs/114/4/

**注意**：114 年未見司法三等法院書記官類科（與 PR 說明一致）。

## 建議 Storage 路徑（私有 bucket: clerk-exam-papers）
official/115/3/{subject_code}/question.pdf
official/114/4/0102/question.pdf
等

## 資料表與 RLS
- Migration：artifacts/clerk_exam_center_migration.sql
- Rollback：artifacts/clerk_exam_center_rollback.sql

答案表已設政策禁止學生直接讀取。

## 解析狀態
本階段尚未進行文字解析與題目匯入（需 PDF 文字擷取工具）。所有題目標記為 NOT_VERIFIED / NEEDS_REVIEW 直到人工或可靠 OCR 核驗。

## 下一步
1. 繼續下載 111–113 年實際存在的三等/四等試題與答案。
2. 擷取答案 PDF 並計算 SHA。
3. 將 migration 提交至 feature/clerk-exam-center-phase1。
4. 更新 PR #483。

**本階段未部署、未修改正式 Supabase。**