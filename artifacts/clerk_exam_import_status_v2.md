# 司法書記官考題匯入階段報告 v2（2026-12-23）

## RLS 安全修正（已完成）
- 修正 `clerk_exam_choices` 的 SELECT 政策：原本 `USING (true)` 已改為僅允許讀取「已核驗且 is_official = true」題目的選項，透過 EXISTS 子查詢避免旁路。
- 新增唯一性索引：來源（roc_year, grade, subject_code, document_type）、題目（exam_year, grade, subject_code, question_number）。
- 新增查詢索引。
- 答案表維持完全禁止 authenticated 直接讀取。

## 目前已下載的官方 PDF（原始檔保留）

### 115 年 司法三等 法院書記官（8 份試題）
| 檔案 | SHA-256 |
|------|---------|
| 國文.pdf | d00430a2a4d8926b99f05c5fe827433cac2a02bf4a4714a2753e533f675d1b4a |
| 法學知識與英文.pdf | c8e5b7cebcaaadac6adfe77366dc6df82b84018336dc6082a62eee853e0e7cac |
| 行政法與法院組織法.pdf | 12549ad709f6ffa06b69cfdeacebd18874b3d1ecb910d63fc5968e20dd7c9199 |
| 民法.pdf | 72795ab025a4657d37196820ad159bfeecca16e084e6f8843607a5d1dd60225d |
| 民事訴訟法.pdf | 1f80c4ce1af0fdba63b976a9ee1b546e9f1cda92092520d17b9af15616d94d2d |
| 強制執行法.pdf | ea7de1b250169e7a4e1ea3c8e1717b24395fc43e5b9d24f5a8d28915b0ee9b48 |
| 刑法.pdf | 1859dbaa2f57fa71996bf753bf2d89b485d38605ae66fff94808e5c3d4c552f7 |
| 刑事訴訟法.pdf | e577900915f0943d8a5e920b2e0dd44152df75001463872e432803475baf1cb9 |

### 114 年 司法四等 法院書記官（6 份試題）
| 科目代碼 | SHA-256 |
|---------|---------|
| 0102 國文 | a9a2f55dff99f15209873684369a90f0e7dce708ca8fa3626118be9828bb698b |
| 0204 法學知識與英文 | bb2ef9e225f2f627cbb5d556d1cdc183a3f27e1475ee29752fc2bfc5a5b77225 |
| 0302 行政法概要 | 209d61acd0a71568745eedfbfd0443af7402abcbd07358cdc58c7c6580e9becf |
| 0405 民法概要 | f57cbcd55d4dc1e7fa9c0b0c8e6bc0ef264e17d7573531aa513eb093fe41fc89 |
| 0408 民刑訴概要 | 04d4361d1bbd0a258255c0fea2ef0374d9d1741623a375abf9c935d4d03abbe9 |
| 0504 刑法概要 | 372b7e5abb21ffafcfa49c0c0174c247a92fa3260775ff025a16ca406cda2688 |

**注意**：114 年官方平台未列出司法三等法院書記官類科。

## 尚未完成
- 110–113 年實際存在的三等／四等試題與答案 PDF 下載
- 所有答案／更正答案 PDF 下載與 SHA
- PDF 文字解析與題目匯入（目前全部為 NOT_VERIFIED / NEEDS_REVIEW）
- 私有 Storage bucket 實際上傳
- 前端連接後端（需在正式匯入後進行）

## 檔案位置
- Migration（已修正 RLS）：`artifacts/clerk_exam_center_migration.sql`
- Rollback：`artifacts/clerk_exam_center_rollback.sql`

**本階段未部署、未修改正式 Supabase、未關閉 RLS、未操作第二基地。**
