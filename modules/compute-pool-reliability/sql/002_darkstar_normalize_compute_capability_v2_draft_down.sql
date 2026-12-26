-- TASK-NORM-D rollback draft. Drops ONLY the v2 functions created by
-- 002_darkstar_normalize_compute_capability_v2_draft.sql.
-- Does NOT touch public.darkstar_normalize_compute_capability or any table rows.
drop function if exists public.darkstar_normalize_compute_capability_v2(text,jsonb,jsonb,jsonb,numeric);
drop function if exists public.darkstar_compute_strip_prior_output_v2(jsonb);
drop function if exists public.darkstar_compute_drop_negative_flags_v2(jsonb);
