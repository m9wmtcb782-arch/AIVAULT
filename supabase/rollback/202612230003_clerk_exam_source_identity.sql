-- rollback_20261223_clerk_exam_backend_phase2.sql
-- 注意：此回滾會刪除司法書記官模考資料、PDF 頁面抽取與使用者作答紀錄；執行前必須先備份。\ndrop table if exists public.clerk_exam_source_pages;
drop table if exists public.clerk_exam_attempt_answers;
drop table if exists public.clerk_exam_attempts;
drop table if exists public.clerk_exam_explanations;
drop table if exists public.clerk_exam_answer_keys;
drop table if exists public.clerk_exam_choices;
drop table if exists public.clerk_exam_questions;
drop table if exists public.clerk_exam_sources;

-- Reverse migration 202612230003:
-- This may fail safely if distinct source rows now share a file hash.
-- Review and consolidate duplicate-hash metadata before restoring global hash uniqueness.
drop index if exists public.clerk_exam_sources_identity_uq;
create unique index if not exists clerk_exam_sources_hash_uq
  on public.clerk_exam_sources(file_sha256) where file_sha256 is not null;
