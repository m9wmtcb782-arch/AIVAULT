-- Staging-only validation for Autonomous Compute Core Phase 1.
-- Run after applying the forward migration in an isolated Supabase project.
-- This file is a verification script, not a production migration.

do $$
declare
  t text;
  rls_enabled boolean;
begin
  foreach t in array array[
    'compute_resource_discovery',
    'compute_node_ownership',
    'compute_node_benchmarks',
    'compute_task_leases'
  ]
  loop
    select c.relrowsecurity into rls_enabled
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relname = t and c.relkind = 'r';

    if coalesce(rls_enabled, false) is not true then
      raise exception 'RLS is not enabled on public.%', t;
    end if;

    if has_table_privilege('anon', format('public.%I', t), 'SELECT')
       or has_table_privilege('anon', format('public.%I', t), 'INSERT')
       or has_table_privilege('authenticated', format('public.%I', t), 'SELECT')
       or has_table_privilege('authenticated', format('public.%I', t), 'INSERT') then
      raise exception 'Unexpected client privilege on public.%', t;
    end if;

    if not has_table_privilege('service_role', format('public.%I', t), 'SELECT')
       or not has_table_privilege('service_role', format('public.%I', t), 'INSERT') then
      raise exception 'Missing service_role privilege on public.%', t;
    end if;
  end loop;

  select c.relrowsecurity into rls_enabled
  from pg_class c
  join pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'public'
    and c.relname = 'compute_node_credentials'
    and c.relkind = 'r';

  if coalesce(rls_enabled, false) is not true then
    raise exception 'RLS is not enabled on public.compute_node_credentials';
  end if;

  if has_table_privilege('anon', 'public.compute_node_credentials', 'SELECT')
     or has_table_privilege('authenticated', 'public.compute_node_credentials', 'SELECT') then
    raise exception 'Client role can read node credential verifiers';
  end if;

  if not has_table_privilege('service_role', 'public.compute_node_credentials', 'SELECT')
     or not has_table_privilege('service_role', 'public.compute_node_credentials', 'INSERT') then
    raise exception 'Missing service_role access to node credential verifiers';
  end if;

  if not exists (
    select 1
    from pg_constraint c
    join pg_class t on t.oid = c.conrelid
    join pg_namespace n on n.oid = t.relnamespace
    join pg_class rt on rt.oid = c.confrelid
    join pg_namespace rn on rn.oid = rt.relnamespace
    where n.nspname = 'public'
      and t.relname = 'compute_task_leases'
      and c.contype = 'f'
      and rn.nspname = 'public'
      and rt.relname = 'compute_mesh_assignments'
      and pg_get_constraintdef(c.oid) like '%(assignment_id)%'
  ) then
    raise exception 'Lease must reference the canonical assignment_id';
  end if;

  if exists (
    select 1
    from information_schema.columns
    where table_schema = 'public'
      and table_name = 'compute_task_leases'
      and column_name in ('task_id', 'node_id', 'slice_index')
  ) then
    raise exception 'Lease duplicates assignment identity columns';
  end if;

  if not exists (
    select 1 from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.proname = 'claim_compute_assignment_lease_v1'
      and p.prosecdef = false
  ) then
    raise exception 'Atomic lease RPC missing or unexpectedly SECURITY DEFINER';
  end if;

  if has_function_privilege('anon', 'public.claim_compute_assignment_lease_v1(text,text,text,integer)', 'EXECUTE')
     or has_function_privilege('authenticated', 'public.claim_compute_assignment_lease_v1(text,text,text,integer)', 'EXECUTE')
     or not has_function_privilege('service_role', 'public.claim_compute_assignment_lease_v1(text,text,text,integer)', 'EXECUTE') then
    raise exception 'Atomic lease RPC execution grants are not service_role-only';
  end if;

  if exists (
    select 1 from pg_policies
    where schemaname = 'public'
      and tablename in (
        'compute_resource_discovery',
        'compute_node_ownership',
        'compute_node_credentials',
        'compute_node_benchmarks',
        'compute_task_leases'
      )
  ) then
    raise exception 'Unexpected RLS policy exists on a Phase 1 table';
  end if;
end
$$;

select
  'PASS: RLS enabled, no client grants/policies, service_role table grants and atomic lease RPC grants present' as validation_result;
