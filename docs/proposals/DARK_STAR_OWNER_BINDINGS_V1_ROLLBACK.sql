-- DESIGN PROPOSAL ONLY — rollback for dark_star_runtime_owner_bindings_v1.
-- Run only if the proposal migration was applied and after checking dependants.
begin;
drop table if exists public.dark_star_runtime_owner_bindings;
commit;
