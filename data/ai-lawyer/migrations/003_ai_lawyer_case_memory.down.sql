-- =====================================================================
-- AIVAULT AI LAWYER — Bot 02（Wave 3）
-- 003 案件記憶回復：只移除 003 新增的資料表、函式與觸發器；不動 001 / 002 物件與既有資料表。可重複執行。
-- =====================================================================
drop table if exists public.ai_lawyer_case_citation_audits;
drop table if exists public.ai_lawyer_case_debate_rounds;
drop table if exists public.ai_lawyer_case_evidence;
drop table if exists public.ai_lawyer_case_facts;
drop table if exists public.ai_lawyer_cases;
drop function if exists public.ai_lawyer_guard_citation_audit_append_only();
drop function if exists public.ai_lawyer_guard_evidence_tier();
