-- clerk_exam_center_rollback.sql
-- 完整回滾

DROP POLICY IF EXISTS "clerk_sources_read_verified" ON public.clerk_exam_sources;
DROP POLICY IF EXISTS "clerk_questions_read_verified" ON public.clerk_exam_questions;
DROP POLICY IF EXISTS "clerk_choices_read" ON public.clerk_exam_choices;
DROP POLICY IF EXISTS "clerk_answer_keys_no_student_read" ON public.clerk_exam_answer_keys;
DROP POLICY IF EXISTS "clerk_explanations_read_after" ON public.clerk_exam_explanations;

DROP TABLE IF EXISTS public.clerk_exam_explanations;
DROP TABLE IF EXISTS public.clerk_exam_answer_keys;
DROP TABLE IF EXISTS public.clerk_exam_choices;
DROP TABLE IF EXISTS public.clerk_exam_questions;
DROP TABLE IF EXISTS public.clerk_exam_sources;