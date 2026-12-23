# 司法書記官考題匯入階段報告 v4（2026-12-23）

## 本階段新增

### 1. 答案清冊下載完成（111–115）
| 年度 | 檔案 | 大小 | SHA-256 |
|------|------|------|---------|
| 111 | 111_answer.pdf | 753,422 | d3b0124fe34fd8bb293ebf00ebddb50a90ea4617dccb1602dc4e65b9e1f78826 |
| 112 | 112_answer.pdf | 221,746 | 6ee438270e5fd51c96fae01395b947bdafc37e195a90d8cf62f989353930a417 |
| 113 | 113_answer.pdf | 173,206 | 85c3c27795a3c926efb4cdcf1cc24e2c9988531fe1ef8986e767a14f3c91174a |
| 114 | 114_answer.pdf | 188,011 | 0122396c9e5d63fc1ca6d94a7172695e087de8cecd4787707217dee4ee8d7f3d |
| 115 | 115_answer.pdf | 182,153 | 885a61b2c39a2296baa08ee1b43900c1824cb9057e0d31954da1f679d004cd0c |

### 2. 113 年四等法院書記官答案片段（可追溯）
從 113_answer.pdf 抽取：
- 國文（1201）：CBCDBAAADB
- 民法概要（2201）：BBCCBCDDDA BACABACDDB CCA#C（第24題一律給分）
- 法學知識與英文（3201）：CBBBBDBBDC DBBDBDDDDB BABDCBCDDA BCBDDDDBAC BCACABAACB
- 刑法概要（4201）：DCDDACDBDC CBCCACADAB A#ABA（第22題答Ｂ或Ｄ者均給分）

### 3. 115 年三等行政法與法院組織法申論題匯入範例
已建立 `clerk_exam_sample_import_115_admin_law.sql`，四題文字直接來自原始 PDF，全部標示 **NEEDS_REVIEW**，無標準答案。

## 累計可追溯原始檔
- 試題 PDF：115 年三等 8 份 + 114 年四等 6 份
- 答案清冊：111–115 年共 5 份

## 尚未完成
- 110–113 年試題 PDF 完整下載
- 答案清冊與各科試題精準對應解析
- 選擇題選項拆分與資料庫實際匯入
- 私有 Storage 上傳
- 前端連接正式題庫

**本階段未部署、未修改正式 Supabase、未關閉 RLS、未操作第二基地。**
