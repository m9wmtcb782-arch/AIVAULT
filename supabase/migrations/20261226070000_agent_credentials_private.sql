-- AIVAULT Bridge v38 credential isolation — ADDITIVE CANDIDATE ONLY.
-- This file has NOT been applied to Supabase.
-- Do not run until Bridge v38 and its caller tests are reviewed.
-- Keeps public.aivault_ai_agents.auth_token_hash and its current grants/policy unchanged.

begin;

create schema if not exists aivault_private authorization postgres;
revoke all on schema aivault_private from public, anon, authenticated, service_role;

create table if not exists aivault_private.agent_credentials (
  agent_id uuid primary key
    references public.aivault_ai_agents(id) on delete cascade,
  token_hash text not null unique
    check (token_hash ~ '^[0-9a-f]{64}$'),
  credential_version integer not null default 1
    check (credential_version > 0),
  created_at timestamptz not null default now(),
  rotated_at timestamptz,
  revoked_at timestamptz,
  last_used_at timestamptz
);

alter table aivault_private.agent_credentials enable row level security;

-- No direct PostgREST access, including service_role. All access is through
-- narrowly-scoped SECURITY DEFINER RPCs owned by postgres.
revoke all on table aivault_private.agent_credentials
  from public, anon, authenticated, service_role;

-- Refuse malformed or duplicate legacy hashes before backfill. Values are
-- never selected into logs or returned by this migration.
do $$
begin
  if exists (
    select 1
    from public.aivault_ai_agents
    where auth_token_hash is not null
      and auth_token_hash !~ '^[0-9a-f]{64}$'
  ) then
    raise exception 'AGENT_CREDENTIAL_BACKFILL_ABORTED: nonstandard legacy hash format';
  end if;

  if exists (
    select auth_token_hash
    from public.aivault_ai_agents
    where auth_token_hash is not null
    group by auth_token_hash
    having count(*) > 1
  ) then
    raise exception 'AGENT_CREDENTIAL_BACKFILL_ABORTED: duplicate legacy token hashes';
  end if;
end
$$;

insert into aivault_private.agent_credentials (agent_id, token_hash)
select id, auth_token_hash
from public.aivault_ai_agents
where auth_token_hash is not null
on conflict (agent_id) do nothing;

-- Assert complete and exact backfill without printing any credential material.
do $$
declare
  source_count bigint;
  matched_count bigint;
begin
  select count(*) into source_count
  from public.aivault_ai_agents
  where auth_token_hash is not null;

  select count(*) into matched_count
  from public.aivault_ai_agents a
  join aivault_private.agent_credentials c
    on c.agent_id = a.id
   and c.token_hash = a.auth_token_hash
   and c.revoked_at is null
  where a.auth_token_hash is not null;

  if source_count <> matched_count then
    raise exception 'AGENT_CREDENTIAL_BACKFILL_ABORTED: source/private row count mismatch';
  end if;
end
$$;

create or replace function public.aivault_lookup_agent_credential(p_token_hash text)
returns uuid
language sql
security definer
set search_path = pg_catalog
as $function$
  select c.agent_id
  from aivault_private.agent_credentials as c
  where c.token_hash = p_token_hash
    and c.revoked_at is null
  limit 1;
$function$;

alter function public.aivault_lookup_agent_credential(text) owner to postgres;
revoke all on function public.aivault_lookup_agent_credential(text)
  from public, anon, authenticated;
grant execute on function public.aivault_lookup_agent_credential(text)
  to service_role;

create or replace function public.aivault_create_agent_with_credential(
  p_agent_key text,
  p_display_name text,
  p_agent_type text,
  p_capabilities jsonb,
  p_token_hash text
)
returns uuid
language plpgsql
security definer
set search_path = pg_catalog
as $function$
declare
  v_agent_id uuid;
  v_capabilities jsonb := coalesce(p_capabilities, '[]'::jsonb);
begin
  if p_agent_key is null or length(btrim(p_agent_key)) = 0 or length(p_agent_key) > 128 then
    raise exception using errcode = '22023', message = 'INVALID_AGENT_KEY';
  end if;

  if p_display_name is null or length(btrim(p_display_name)) = 0 or length(p_display_name) > 100 then
    raise exception using errcode = '22023', message = 'INVALID_DISPLAY_NAME';
  end if;

  if p_agent_type is null or p_agent_type not in ('ai_agent', 'service_agent') then
    raise exception using errcode = '22023', message = 'INVALID_AGENT_TYPE';
  end if;

  if jsonb_typeof(v_capabilities) <> 'array' then
    raise exception using errcode = '22023', message = 'INVALID_CAPABILITIES';
  end if;

  if jsonb_array_length(v_capabilities) > 50 then
    raise exception using errcode = '22023', message = 'TOO_MANY_CAPABILITIES';
  end if;

  if p_token_hash is null or p_token_hash !~ '^[0-9a-f]{64}$' then
    raise exception using errcode = '22023', message = 'INVALID_CREDENTIAL_HASH';
  end if;

  -- Caller cannot choose role or permission bits. New agents receive only
  -- this server-defined baseline. Compute/review/owner/roster permissions
  -- require a separate audited owner approval flow.
  insert into public.aivault_ai_agents (
    agent_key,
    display_name,
    agent_type,
    role,
    capabilities,
    permissions,
    endpoint_url,
    status,
    auth_token_hash,
    last_seen_at
  ) values (
    btrim(p_agent_key),
    btrim(p_display_name),
    p_agent_type,
    'agent',
    v_capabilities,
    jsonb_build_object(
      'message_write', true,
      'task_progress_write', true,
      'task_result_write', true,
      'assist_request', true,
      'heartbeat_write', true,
      'compute_request', false,
      'review_write', false,
      'owner_control', false,
      'roster_read', false
    ),
    null,
    'online',
    null,
    now()
  )
  returning id into v_agent_id;

  insert into aivault_private.agent_credentials (agent_id, token_hash)
  values (v_agent_id, p_token_hash);

  return v_agent_id;
end
$function$;

alter function public.aivault_create_agent_with_credential(text, text, text, jsonb, text) owner to postgres;
revoke all on function public.aivault_create_agent_with_credential(text, text, text, jsonb, text)
  from public, anon, authenticated;
grant execute on function public.aivault_create_agent_with_credential(text, text, text, jsonb, text)
  to service_role;

create or replace function public.aivault_issue_agent_credential(
  p_agent_id uuid,
  p_token_hash text
)
returns boolean
language plpgsql
security definer
set search_path = pg_catalog
as $function$
declare
  v_rows integer;
begin
  if p_agent_id is null or p_token_hash is null or p_token_hash !~ '^[0-9a-f]{64}
  p_agent_id uuid,
  p_new_token_hash text
)
returns boolean
language plpgsql
security definer
set search_path = pg_catalog
as $function$
declare
  v_rows integer;
begin
  if p_agent_id is null or p_new_token_hash is null or p_new_token_hash !~ '^[0-9a-f]{64}$' then
    raise exception using errcode = '22023', message = 'INVALID_ROTATION_INPUT';
  end if;

  update aivault_private.agent_credentials
  set token_hash = p_new_token_hash,
      credential_version = credential_version + 1,
      rotated_at = now(),
      revoked_at = null
  where agent_id = p_agent_id;

  get diagnostics v_rows = row_count;
  return v_rows = 1;
end
$function$;

alter function public.aivault_rotate_agent_credential(uuid, text) owner to postgres;
revoke all on function public.aivault_rotate_agent_credential(uuid, text)
  from public, anon, authenticated;
grant execute on function public.aivault_rotate_agent_credential(uuid, text)
  to service_role;

create or replace function public.aivault_revoke_agent_credential(p_agent_id uuid)
returns boolean
language plpgsql
security definer
set search_path = pg_catalog
as $function$
declare
  v_rows integer;
begin
  update aivault_private.agent_credentials
  set revoked_at = coalesce(revoked_at, now())
  where agent_id = p_agent_id;

  get diagnostics v_rows = row_count;
  return v_rows = 1;
end
$function$;

alter function public.aivault_revoke_agent_credential(uuid) owner to postgres;
revoke all on function public.aivault_revoke_agent_credential(uuid)
  from public, anon, authenticated;
grant execute on function public.aivault_revoke_agent_credential(uuid)
  to service_role;

commit;
 then
    raise exception using errcode = '22023', message = 'INVALID_ISSUE_INPUT';
  end if;

  if not exists (
    select 1 from public.aivault_ai_agents where id = p_agent_id
  ) then
    return false;
  end if;

  -- One active credential per agent in this first cut. A later multi-token
  -- design requires a separate reviewed migration and caller contract.
  insert into aivault_private.agent_credentials (agent_id, token_hash)
  values (p_agent_id, p_token_hash)
  on conflict (agent_id) do nothing;

  get diagnostics v_rows = row_count;
  return v_rows = 1;
end
$function$;

alter function public.aivault_issue_agent_credential(uuid, text) owner to postgres;
revoke all on function public.aivault_issue_agent_credential(uuid, text)
  from public, anon, authenticated;
grant execute on function public.aivault_issue_agent_credential(uuid, text)
  to service_role;

create or replace function public.aivault_rotate_agent_credential(
  p_agent_id uuid,
  p_new_token_hash text
)
returns boolean
language plpgsql
security definer
set search_path = pg_catalog
as $function$
declare
  v_rows integer;
begin
  if p_agent_id is null or p_new_token_hash is null or p_new_token_hash !~ '^[0-9a-f]{64}$' then
    raise exception using errcode = '22023', message = 'INVALID_ROTATION_INPUT';
  end if;

  update aivault_private.agent_credentials
  set token_hash = p_new_token_hash,
      credential_version = credential_version + 1,
      rotated_at = now(),
      revoked_at = null
  where agent_id = p_agent_id;

  get diagnostics v_rows = row_count;
  return v_rows = 1;
end
$function$;

alter function public.aivault_rotate_agent_credential(uuid, text) owner to postgres;
revoke all on function public.aivault_rotate_agent_credential(uuid, text)
  from public, anon, authenticated;
grant execute on function public.aivault_rotate_agent_credential(uuid, text)
  to service_role;

create or replace function public.aivault_revoke_agent_credential(p_agent_id uuid)
returns boolean
language plpgsql
security definer
set search_path = pg_catalog
as $function$
declare
  v_rows integer;
begin
  update aivault_private.agent_credentials
  set revoked_at = coalesce(revoked_at, now())
  where agent_id = p_agent_id;

  get diagnostics v_rows = row_count;
  return v_rows = 1;
end
$function$;

alter function public.aivault_revoke_agent_credential(uuid) owner to postgres;
revoke all on function public.aivault_revoke_agent_credential(uuid)
  from public, anon, authenticated;
grant execute on function public.aivault_revoke_agent_credential(uuid)
  to service_role;

commit;
