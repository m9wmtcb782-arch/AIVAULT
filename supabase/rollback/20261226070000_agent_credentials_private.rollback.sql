-- AIVAULT Bridge v38 credential isolation rollback helper.
-- NOT EXECUTED. Run only when reverting Bridge v38 to v37.
-- This copies active private hashes back into the legacy public column so v37
-- can authenticate newly registered agents. Doing so restores the known
-- credential-verifier exposure while the old public SELECT policy/grants exist.
-- Keep the private table/functions; do not drop credentials during rollback.

begin;

update public.aivault_ai_agents as a
set auth_token_hash = c.token_hash
from aivault_private.agent_credentials as c
where c.agent_id = a.id
  and c.revoked_at is null;

update public.aivault_ai_agents as a
set auth_token_hash = null
from aivault_private.agent_credentials as c
where c.agent_id = a.id
  and c.revoked_at is not null;

commit;

-- If a later Phase C release has revoked legacy SELECT, restoring v37 requires
-- explicit owner approval because the following reopens the known exposure.
-- Do not uncomment automatically.
--
-- grant select on table public.aivault_ai_agents to anon, authenticated;
-- do $$
-- begin
--   if not exists (
--     select 1 from pg_policies
--     where schemaname = 'public'
--       and tablename = 'aivault_ai_agents'
--       and policyname = 'public_read_ai_agents'
--   ) then
--     execute 'create policy public_read_ai_agents on public.aivault_ai_agents for select to anon, authenticated using (true)';
--   end if;
-- end
-- $$;
--
-- Do not drop aivault_private.agent_credentials or its RPCs as part of this
-- rollback. Retain the private copy for forward recovery and reconciliation.
