-- TASK-POOL-C DRAFT ROLLBACK — NOT APPLIED.
-- Removes only the NEW v2 functions added by 001_darkstar_rank_compute_nodes_patch_draft.sql.
-- public.darkstar_rank_compute_nodes (original) is never modified by the up draft, so the prior
-- definition remains exactly as before. No table rows are touched or deleted; RLS untouched.

BEGIN;

DROP FUNCTION IF EXISTS public.darkstar_rank_compute_nodes_v2(jsonb);
DROP FUNCTION IF EXISTS public.darkstar_compute_node_is_fresh_v2(timestamptz, timestamptz, interval, interval);

COMMIT;
