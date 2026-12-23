-- clerk_exam_sample_import_115_admin_law.sql
-- 115 年三等司法書記官「行政法與法院組織法」申論題可追溯匯入範例
-- 來源：原始 PDF 文字抽取（NEEDS_REVIEW）
-- 本檔僅供 feature/clerk-exam-center-phase1 分支參考
-- 不直接套用至正式 Supabase

INSERT INTO public.clerk_exam_questions (
  exam_year, grade, subject_code, subject_name,
  question_number, question_type, question_text,
  points, page_number, is_official, verification_status
) VALUES
(115, 3, 'admin_law', '行政法與法院組織法',
 '1', 'essay',
 '原則上須先經訴願程序始得提起之行政訴訟類型為何？作為補充性之行政訴訟類型為何？其各自之訴訟法定要件為何？',
 25, 1, true, 'NEEDS_REVIEW'),
(115, 3, 'admin_law', '行政法與法院組織法',
 '2', 'essay',
 '訴願有那兩種類型？其各自提起之要件為何？',
 25, 1, true, 'NEEDS_REVIEW'),
(115, 3, 'admin_law', '行政法與法院組織法',
 '3', 'essay',
 '法院組織法第 90 條關於公開播送之規定，法律審採「原則公開、例外不公開」；事實審則採「原則不公開、例外公開」之設計，理由何在？最高法院、大法庭於公開行訴訟之言詞辯論時所為之錄音、錄影，得裁定不予公開播送之情形為何？得將其錄音、錄影予以變聲、變像之情形為何？',
 25, 1, true, 'NEEDS_REVIEW'),
(115, 3, 'admin_law', '行政法與法院組織法',
 '4', 'essay',
 '法院開庭審理民事訴訟事件言詞辯論程序，書記官應如何記載筆錄？審判長關於筆錄記載之命令，書記官認其不當時，應為如何之處置？',
 25, 1, true, 'NEEDS_REVIEW');

-- 注意：以上文字直接來自原始 PDF 抽取，未自行改寫。
-- 無官方標準答案（申論題），answer_keys 不填。
-- 全部標示 NEEDS_REVIEW，不得視為已核驗正式題目。
-- 本 SQL 僅供分支開發參考，未執行於正式資料庫。