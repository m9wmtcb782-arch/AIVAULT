-- clerk_exam_center_rollback.sql
-- 完整回滾（含修正後的政策與索引）

DROP POLICY IF EXISTS "clerk_sources_read_verified" ON public.clerk_exam_sources;
DROP POLICY IF EXISTS "clerk_questions_read_verified" ON public.clerk_exam_questions;
DROP POLICY IF EXISTS "clerk_choices_read_verified" ON public.clerk_exam_choices;
DROP POLICY IF EXISTS "clerk_choices_read" ON public.clerk_exam_choices;
DROP POLICY IF EXISTS "clerk_answer_keys_no_student_read" ON public.clerk_exam_answer_keys;
DROP POLICY IF EXISTS "clerk_explanations_read_verified" ON public.clerk_exam_explanations;
DROP POLICY IF EXISTS "clerk_explanations_read_after" ON public.clerk_exam_explanations;

DROP INDEX IF EXISTS public.idx_clerk_sources_unique;
DROP INDEX IF EXISTS public.idx_clerk_questions_unique;
DROP INDEX IF EXISTS public.idx_clerk_questions_year_grade;
DROP INDEX IF EXISTS public.idx_clerk_choices_question;

DROP TABLE IF EXISTS public.clerk_exam_explanations;
DROP TABLE IF EXISTS public.clerk_exam_answer_keys;
DROP TABLE IF EXISTS public.clerk_exam_choices;
DROP TABLE IF EXISTS public.clerk_exam_questions;
DROP TABLE IF EXISTS public.clerk_exam_sources;