-- clerk_exam_personal_records_rollback.sql
-- 回滾個人作答紀錄資料表

DROP POLICY IF EXISTS "clerk_sessions_own" ON public.clerk_exam_sessions;
DROP POLICY IF EXISTS "clerk_attempts_own" ON public.clerk_exam_attempts;
DROP POLICY IF EXISTS "clerk_weaknesses_own" ON public.clerk_exam_weaknesses;

DROP TABLE IF EXISTS public.clerk_exam_weaknesses;
DROP TABLE IF EXISTS public.clerk_exam_attempts;
DROP TABLE IF EXISTS public.clerk_exam_sessions;