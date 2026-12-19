-- =====================================================================
-- AIVAULT AI LAWYER — Bot 02（Wave 3）
-- 002 搜尋索引草稿回復：只移除 002 新增的索引與檢視，不動 001 物件與任何資料。可重複執行。
-- =====================================================================
drop view if exists public.ai_lawyer_searchable_records_v;
drop index if exists public.ai_lawyer_judgments_cause_pattern_idx;
drop index if exists public.ai_lawyer_legal_records_title_pattern_idx;
drop index if exists public.ai_lawyer_legal_records_search_idx;
drop index if exists public.ai_lawyer_statute_versions_statute_current_idx;
drop index if exists public.ai_lawyer_statute_articles_version_key_idx;
drop index if exists public.ai_lawyer_statutes_jur_code_status_idx;
drop index if exists public.ai_lawyer_statutes_title_pattern_idx;
