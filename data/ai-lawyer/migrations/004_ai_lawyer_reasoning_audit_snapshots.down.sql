-- =====================================================================
-- AIVAULT AI LAWYER — Bot 02（Wave 5）
-- 004 回復：只移除 004 新增的資料表、觸發器與函式；不動 001–003 物件與既有資料表。可重複執行。
-- =====================================================================
begin;
drop trigger if exists ai_lawyer_reasoning_audit_snapshots_immutable on public.ai_lawyer_reasoning_audit_snapshots;
drop table if exists public.ai_lawyer_reasoning_audit_snapshots;
drop function if exists public.ai_lawyer_guard_reasoning_audit_snapshot_immutable();
commit;
