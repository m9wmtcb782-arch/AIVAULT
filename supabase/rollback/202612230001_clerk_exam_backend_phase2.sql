-- rollback_20261223_clerk_exam_backend_phase2.sql
-- 注意：此回滾會刪除司法書記官模考資料、PDF 頁面抽取與使用者作答紀錄；執行前必須先備份。\ndrop table if exists public.clerk_exam_source_pages;
drop table if exists public.clerk_exam_attempt_answers;
drop table if exists public.clerk_exam_attempts;
drop table if exists public.clerk_exam_explanations;
drop table if exists public.clerk_exam_answer_keys;
drop table if exists public.clerk_exam_choices;
drop table if exists public.clerk_exam_questions;
drop table if exists public.clerk_exam_sources;
