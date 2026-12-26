-- Post-migration assertions for the Bridge v38 private credential store.
-- Run only in a disposable/staging database or after an approved migration.
-- This script never selects or prints token hashes.

do $$
declare
  v_rls boolean;
begin
  if to_regnamespace('aivault_private') is null then
    raise exception 'ASSERTION_FAILED: private schema missing';
  end if;

  if to_regclass('aivault_private.agent_credentials') is null then
    raise exception 'ASSERTION_FAILED: private credential table missing';
  end if;

  select c.relrowsecurity into v_rls
  from pg_class c
  where c.oid = 'aivault_private.agent_credentials'::regclass;

  if not coalesce(v_rls, false) then
    raise exception 'ASSERTION_FAILED: RLS is not enabled';
  end if;

  if exists (
    select 1 from pg_policies
    where schemaname = 'aivault_private'
      and tablename = 'agent_credentials'
  ) then
    raise exception 'ASSERTION_FAILED: unexpected direct table policy exists';
  end if;

  if has_schema_privilege('anon', 'aivault_private', 'USAGE')
     or has_schema_privilege('authenticated', 'aivault_private', 'USAGE')
     or has_schema_privilege('service_role', 'aivault_private', 'USAGE') then
    raise exception 'ASSERTION_FAILED: application role has private schema USAGE';
  end if;

  if has_table_privilege('anon', 'aivault_private.agent_credentials', 'SELECT')
     or has_table_privilege('authenticated', 'aivault_private.agent_credentials', 'SELECT')
     or has_table_privilege('service_role', 'aivault_private.agent_credentials', 'SELECT') then
    raise exception 'ASSERTION_FAILED: application role has direct credential table SELECT';
  end if;

  if has_function_privilege('anon', 'public.aivault_lookup_agent_credential(text)'::regprocedure, 'EXECUTE')
     or has_function_privilege('authenticated', 'public.aivault_lookup_agent_credential(text)'::regprocedure, 'EXECUTE')
     or not has_function_privilege('service_role', 'public.aivault_lookup_agent_credential(text)'::regprocedure, 'EXECUTE') then
    raise exception 'ASSERTION_FAILED: credential lookup RPC grants are incorrect';
  end if;

  if has_function_privilege('anon', 'public.aivault_create_agent_with_credential(text,text,text,jsonb,text)'::regprocedure, 'EXECUTE')
     or has_function_privilege('authenticated', 'public.aivault_create_agent_with_credential(text,text,text,jsonb,text)'::regprocedure, 'EXECUTE')
     or not has_function_privilege('service_role', 'public.aivault_create_agent_with_credential(text,text,text,jsonb,text)'::regprocedure, 'EXECUTE') then
    raise exception 'ASSERTION_FAILED: agent creation RPC grants are incorrect';
  end if;



  if has_function_privilege('anon', 'public.aivault_issue_agent_credential(uuid,text)'::regprocedure, 'EXECUTE')
     or has_function_privilege('authenticated', 'public.aivault_issue_agent_credential(uuid,text)'::regprocedure, 'EXECUTE')
     or not has_function_privilege('service_role', 'public.aivault_issue_agent_credential(uuid,text)'::regprocedure, 'EXECUTE') then
    raise exception 'ASSERTION_FAILED: credential issue RPC grants are incorrect';
  end if;

  if has_function_privilege('anon', 'public.aivault_rotate_agent_credential(uuid,text)'::regprocedure, 'EXECUTE')
     or has_function_privilege('authenticated', 'public.aivault_rotate_agent_credential(uuid,text)'::regprocedure, 'EXECUTE')
     or not has_function_privilege('service_role', 'public.aivault_rotate_agent_credential(uuid,text)'::regprocedure, 'EXECUTE') then
    raise exception 'ASSERTION_FAILED: credential rotation RPC grants are incorrect';
  end if;

  if has_function_privilege('anon', 'public.aivault_revoke_agent_credential(uuid)'::regprocedure, 'EXECUTE')
     or has_function_privilege('authenticated', 'public.aivault_revoke_agent_credential(uuid)'::regprocedure, 'EXECUTE')
     or not has_function_privilege('service_role', 'public.aivault_revoke_agent_credential(uuid)'::regprocedure, 'EXECUTE') then
    raise exception 'ASSERTION_FAILED: credential revocation RPC grants are incorrect';
  end if;

  if exists (
    select 1
    from public.aivault_ai_agents a
    left join aivault_private.agent_credentials c
      on c.agent_id = a.id
     and c.token_hash = a.auth_token_hash
     and c.revoked_at is null
    where a.auth_token_hash is not null
      and c.agent_id is null
  ) then
    raise exception 'ASSERTION_FAILED: legacy credential backfill mismatch';
  end if;
end
$$;
