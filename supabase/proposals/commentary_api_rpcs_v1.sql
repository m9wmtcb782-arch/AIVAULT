-- PROPOSAL ONLY — DO NOT APPLY TO ANY DATABASE.
-- Transactional write RPCs for the commentary API.
-- SECURITY INVOKER only. EXECUTE is restricted to service_role; the Edge Function
-- must validate the caller JWT and derive p_owner_id from the verified user.
-- These functions are not deployed and this file is not a migration.

begin;

-- One draft stream per case and owner; one copy of a source URL per case.
create unique index if not exists commentary_drafts_case_owner_unique
  on public.commentary_drafts(case_id, owner_id);
create unique index if not exists commentary_sources_case_owner_url_unique
  on public.commentary_sources(case_id, owner_id, source_url);

-- A blocked attempt must be recordable even when the user has not connected a
-- publishing account. No authorization row is created by this function.
alter table public.commentary_publication_attempts
  alter column authorization_id drop not null;

create or replace function public.commentary_create_case(
  p_owner_id uuid,
  p_idempotency_key text,
  p_mode text,
  p_topic text,
  p_title text,
  p_instruction text,
  p_source_urls text[]
)
returns jsonb
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  v_case public.commentary_cases%rowtype;
  v_existing boolean := false;
begin
  select * into v_case
  from public.commentary_cases
  where owner_id = p_owner_id and idempotency_key = p_idempotency_key
  for update;

  if found then
    v_existing := true;
    if v_case.mode <> p_mode or v_case.topic <> p_topic
       or v_case.title <> p_title or v_case.instruction <> p_instruction then
      raise exception 'IDEMPOTENCY_CONFLICT';
    end if;
  else
    insert into public.commentary_cases (
      owner_id, idempotency_key, mode, topic, title, instruction
    ) values (
      p_owner_id, p_idempotency_key, p_mode, p_topic, p_title, p_instruction
    ) returning * into v_case;
  end if;

  insert into public.commentary_sources(case_id, owner_id, source_url)
  select v_case.id, p_owner_id, source_url
  from unnest(coalesce(p_source_urls, array[]::text[])) as source_url
  on conflict (case_id, owner_id, source_url) do nothing;

  return jsonb_build_object(
    'case', to_jsonb(v_case),
    'sources', coalesce((
      select jsonb_agg(to_jsonb(s) order by s.created_at, s.id)
      from public.commentary_sources s
      where s.case_id = v_case.id and s.owner_id = p_owner_id
    ), '[]'::jsonb),
    'idempotentReplay', v_existing
  );
end;
$$;

create or replace function public.commentary_add_sources(
  p_owner_id uuid,
  p_case_id uuid,
  p_urls text[]
)
returns jsonb
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  v_rows jsonb;
begin
  if not exists (
    select 1 from public.commentary_cases
    where id = p_case_id and owner_id = p_owner_id
  ) then
    raise exception 'NOT_FOUND';
  end if;

  insert into public.commentary_sources(case_id, owner_id, source_url)
  select p_case_id, p_owner_id, source_url
  from unnest(coalesce(p_urls, array[]::text[])) as source_url
  on conflict (case_id, owner_id, source_url) do nothing;

  select coalesce(jsonb_agg(to_jsonb(s) order by s.created_at, s.id), '[]'::jsonb)
  into v_rows
  from public.commentary_sources s
  where s.case_id = p_case_id and s.owner_id = p_owner_id;

  return v_rows;
end;
$$;

create or replace function public.commentary_create_draft(
  p_owner_id uuid,
  p_case_id uuid,
  p_expected_version integer,
  p_content jsonb,
  p_content_sha256 text
)
returns jsonb
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  v_draft public.commentary_drafts%rowtype;
  v_version integer;
  v_version_row public.commentary_draft_versions%rowtype;
begin
  if not exists (
    select 1 from public.commentary_cases
    where id = p_case_id and owner_id = p_owner_id
  ) then
    raise exception 'NOT_FOUND';
  end if;
  if p_content_sha256 !~ '^[0-9a-f]{64}$' then
    raise exception 'DRAFT_HASH_INVALID';
  end if;

  insert into public.commentary_drafts(case_id, owner_id)
  values (p_case_id, p_owner_id)
  on conflict (case_id, owner_id) do nothing;

  select * into v_draft
  from public.commentary_drafts
  where case_id = p_case_id and owner_id = p_owner_id
  for update;

  if v_draft.current_version <> p_expected_version then
    raise exception 'VERSION_CONFLICT';
  end if;

  -- Any approval for the prior version becomes unusable as soon as a new
  -- version is created. Preserve the approval and append an invalidation event.
  insert into public.commentary_approval_events (
    approval_id, case_id, owner_id, event_type, actor_id, reason
  )
  select a.id, p_case_id, p_owner_id, 'INVALIDATED', p_owner_id,
         'A newer draft version was created'
  from public.commentary_approvals a
  where a.draft_id = v_draft.id
    and not exists (
      select 1 from public.commentary_approval_events e
      where e.approval_id = a.id and e.event_type in ('INVALIDATED','REVOKED')
    );

  v_version := v_draft.current_version + 1;
  insert into public.commentary_draft_versions (
    draft_id, case_id, owner_id, version, content_sha256, content, created_by
  ) values (
    v_draft.id, p_case_id, p_owner_id, v_version, p_content_sha256, p_content, p_owner_id
  ) returning * into v_version_row;

  update public.commentary_drafts
  set current_version = v_version,
      current_content_sha256 = p_content_sha256,
      updated_at = now()
  where id = v_draft.id and owner_id = p_owner_id;

  insert into public.commentary_audit_events(case_id, owner_id, actor_id, event_type, event_payload)
  values (
    p_case_id, p_owner_id, p_owner_id, 'DRAFT_VERSION_CREATED',
    jsonb_build_object('draft_id', v_draft.id, 'version', v_version, 'sha256', p_content_sha256)
  );

  return jsonb_build_object(
    'draft', to_jsonb(v_draft) || jsonb_build_object(
      'current_version', v_version,
      'current_content_sha256', p_content_sha256
    ),
    'version', to_jsonb(v_version_row)
  );
end;
$$;

create or replace function public.commentary_create_approval(
  p_owner_id uuid,
  p_case_id uuid,
  p_version integer,
  p_content_sha256 text
)
returns jsonb
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  v_approval public.commentary_approvals%rowtype;
  v_draft public.commentary_drafts%rowtype;
  v_version_id uuid;
begin
  select * into v_draft
  from public.commentary_drafts
  where case_id = p_case_id and owner_id = p_owner_id
  for update;

  if not found then raise exception 'NOT_FOUND'; end if;
  if v_draft.current_version <> p_version
     or v_draft.current_content_sha256 <> p_content_sha256 then
    raise exception 'VERSION_CONFLICT';
  end if;

  select id into v_version_id
  from public.commentary_draft_versions
  where draft_id = v_draft.id and case_id = p_case_id and owner_id = p_owner_id
    and version = p_version and content_sha256 = p_content_sha256;

  if v_version_id is null then raise exception 'VERSION_CONFLICT'; end if;

  insert into public.commentary_approvals (
    draft_id, draft_version_id, case_id, owner_id, version,
    content_sha256, approver_id, approval_status
  ) values (
    v_draft.id, v_version_id, p_case_id, p_owner_id, p_version,
    p_content_sha256, p_owner_id, 'APPROVED'
  ) returning * into v_approval;

  insert into public.commentary_audit_events(case_id, owner_id, actor_id, event_type, event_payload)
  values (
    p_case_id, p_owner_id, p_owner_id, 'DRAFT_APPROVED',
    jsonb_build_object('approval_id', v_approval.id, 'version', p_version, 'sha256', p_content_sha256)
  );

  return to_jsonb(v_approval);
end;
$$;

create or replace function public.commentary_record_blocked_publication(
  p_owner_id uuid,
  p_case_id uuid,
  p_version integer,
  p_content_sha256 text,
  p_platform text,
  p_target text,
  p_reason text
)
returns jsonb
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  v_version_id uuid;
  v_attempt public.commentary_publication_attempts%rowtype;
begin
  select id into v_version_id
  from public.commentary_draft_versions
  where case_id = p_case_id and owner_id = p_owner_id
    and version = p_version and content_sha256 = p_content_sha256;

  if v_version_id is null then raise exception 'VERSION_CONFLICT'; end if;

  insert into public.commentary_publication_attempts (
    case_id, owner_id, draft_version_id, authorization_id, platform,
    target_ref, attempt_status, result_metadata
  ) values (
    p_case_id, p_owner_id, v_version_id, null, p_platform,
    p_target, 'BLOCKED', jsonb_build_object('reason', p_reason, 'externalPublicationAllowed', false)
  ) returning * into v_attempt;

  insert into public.commentary_audit_events(case_id, owner_id, actor_id, event_type, event_payload)
  values (
    p_case_id, p_owner_id, p_owner_id, 'PUBLICATION_BLOCKED',
    jsonb_build_object('attempt_id', v_attempt.id, 'platform', p_platform, 'reason', p_reason)
  );

  return to_jsonb(v_attempt);
end;
$$;

revoke all on function public.commentary_create_case(uuid,text,text,text,text,text,text[]) from public, anon, authenticated;
revoke all on function public.commentary_add_sources(uuid,uuid,text[]) from public, anon, authenticated;
revoke all on function public.commentary_create_draft(uuid,uuid,integer,jsonb,text) from public, anon, authenticated;
revoke all on function public.commentary_create_approval(uuid,uuid,integer,text) from public, anon, authenticated;
revoke all on function public.commentary_record_blocked_publication(uuid,uuid,integer,text,text,text,text) from public, anon, authenticated;
grant execute on function public.commentary_create_case(uuid,text,text,text,text,text,text[]) to service_role;
grant execute on function public.commentary_add_sources(uuid,uuid,text[]) to service_role;
grant execute on function public.commentary_create_draft(uuid,uuid,integer,jsonb,text) to service_role;
grant execute on function public.commentary_create_approval(uuid,uuid,integer,text) to service_role;
grant execute on function public.commentary_record_blocked_publication(uuid,uuid,integer,text,text,text,text) to service_role;

comment on function public.commentary_create_draft(uuid,uuid,integer,jsonb,text) is
  'PROPOSAL ONLY. Atomic optimistic-concurrency draft version insert; SECURITY INVOKER.';
comment on function public.commentary_create_approval(uuid,uuid,integer,text) is
  'PROPOSAL ONLY. Approval binds current immutable draft version and SHA-256; SECURITY INVOKER.';

rollback;
-- Intentional rollback: proposal only; do not execute against a real database.
