-- 還原：刪除 fiscal_year+id 索引（不影響資料、RLS）
drop index if exists public.national_audit_parsed_rows_fy_id_idx;
