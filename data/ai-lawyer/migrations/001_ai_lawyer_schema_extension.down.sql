-- =====================================================================
-- AIVAULT AI LAWYER — Bot 02（後端資料工程）
-- 001_ai_lawyer_schema_extension.down.sql
-- 完整回復 001_ai_lawyer_schema_extension.up.sql。
-- 只刪除 up.sql 新增的物件（皆以 ai_lawyer_ 前綴命名）。
-- 不會 DROP / ALTER / DELETE 任何既有資料表或資料，包括：
--   dark_star_legal_sources、dark_star_legal_sections、dark_star_legal_citations、
--   dark_star_legal_ingestion_runs、dark_star_legal_uploads、legal_cases、legal_citations、
--   dark_star_ebooks、dark_star_ebook_pages、dark_star_ebook_toc、dark_star_ebook_ingestion_jobs。
-- 新表對既有資料表的 FK 屬於新表本身，隨新表一起移除。
-- 狀態：REQUIRES TEST（尚未在任何 Postgres 實例實際執行）。
-- 注意：若第二階段已匯入資料，執行本檔會刪除 ai_lawyer_* 內的匯入資料；
--       執行前請先匯出備份 ai_lawyer_* 資料表。
-- =====================================================================

begin;

-- Steps 1–3 新增物件（先移除，再移除第一階段物件）
drop function if exists public.ai_lawyer_legal_record_at(text, date, text);
drop view if exists public.ai_lawyer_legal_records_v;
drop trigger if exists ai_lawyer_legal_records_conflict_bi on public.ai_lawyer_legal_records;
drop trigger if exists ai_lawyer_legal_records_immutable_bu on public.ai_lawyer_legal_records;
drop trigger if exists ai_lawyer_legal_records_append_only_bd on public.ai_lawyer_legal_records;
drop function if exists public.ai_lawyer_detect_version_conflict();
drop function if exists public.ai_lawyer_guard_legal_record_update();
drop function if exists public.ai_lawyer_guard_legal_record_delete();
drop table if exists public.ai_lawyer_version_conflicts;
drop table if exists public.ai_lawyer_legal_records;

drop function if exists public.ai_lawyer_statute_articles_at(text, date, text, text);

drop view if exists public.ai_lawyer_current_articles_v;

drop table if exists public.ai_lawyer_sentiment_snapshots;
drop table if exists public.ai_lawyer_news_items;
drop table if exists public.ai_lawyer_citations;
drop table if exists public.ai_lawyer_interpretations;
drop table if exists public.ai_lawyer_judgments;
drop table if exists public.ai_lawyer_statute_diffs;
drop table if exists public.ai_lawyer_statute_articles;
drop table if exists public.ai_lawyer_statute_versions;
drop table if exists public.ai_lawyer_statutes;
drop table if exists public.ai_lawyer_import_failures;
drop table if exists public.ai_lawyer_import_batches;
drop table if exists public.ai_lawyer_data_sources;
drop table if exists public.ai_lawyer_jurisdictions;

commit;

-- 回復後驗證（唯讀，可另外執行）：
-- select table_name from information_schema.tables
--  where table_schema = 'public' and table_name like 'ai\_lawyer\_%';   -- 應為 0 列
-- select relname, relrowsecurity from pg_class
--  where relname like 'dark\_star\_legal\_%';                            -- 應與回復前相同
