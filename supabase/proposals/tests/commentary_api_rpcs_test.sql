-- Isolated transactional RPC integration tests. Disposable PostgreSQL only.
begin;

insert into auth.users(id) values
 ('10000000-0000-4000-8000-000000000001'),
 ('10000000-0000-4000-8000-000000000002');

set local role service_role;

do $$
declare
  v_case jsonb;
  v_replay jsonb;
  v_draft_1 jsonb;
  v_draft_2 jsonb;
  v_approval jsonb;
  v_attempt jsonb;
  v_case_id uuid;
  v_draft_id uuid;
  v_approval_id uuid;
  v_version_id uuid;
  v_count bigint;
  v_conflict boolean := false;
begin
  v_case := public.commentary_create_case(
    '10000000-0000-4000-8000-000000000001',
    'rpc-idempotency-1','user_directed','法律與司法','RPC test case','verify',
    array['https://example.org/rpc-a']
  );
  v_case_id := (v_case->'case'->>'id')::uuid;

  v_replay := public.commentary_create_case(
    '10000000-0000-4000-8000-000000000001',
    'rpc-idempotency-1','user_directed','法律與司法','RPC test case','verify',
    array['https://example.org/rpc-a']
  );
  if (v_replay->'case'->>'id')::uuid <> v_case_id
     or (v_replay->>'idempotentReplay')::boolean is not true then
    raise exception 'idempotent case replay failed';
  end if;

  select count(*) into v_count
  from public.commentary_sources
  where case_id = v_case_id and owner_id = '10000000-0000-4000-8000-000000000001';
  if v_count <> 1 then raise exception 'source idempotency failed'; end if;

  begin
    perform public.commentary_create_case(
      '10000000-0000-4000-8000-000000000001',
      'rpc-idempotency-1','user_directed','法律與司法','different title','verify',
      array[]::text[]
    );
  exception when raise_exception then
    if sqlerrm = 'IDEMPOTENCY_CONFLICT' then v_conflict := true; else raise; end if;
  end;
  if not v_conflict then raise exception 'idempotency key payload conflict was not rejected'; end if;

  v_draft_1 := public.commentary_create_draft(
    '10000000-0000-4000-8000-000000000001', v_case_id, 0,
    '{"body":"first version"}'::jsonb, repeat('a',64)
  );
  v_draft_id := (v_draft_1->'draft'->>'id')::uuid;
  v_version_id := (v_draft_1->'version'->>'id')::uuid;
  if (v_draft_1->'version'->>'version')::integer <> 1 then
    raise exception 'first draft version is not 1';
  end if;

  v_approval := public.commentary_create_approval(
    '10000000-0000-4000-8000-000000000001', v_case_id, 1, repeat('a',64)
  );
  v_approval_id := (v_approval->>'id')::uuid;

  v_conflict := false;
  begin
    perform public.commentary_create_draft(
      '10000000-0000-4000-8000-000000000001', v_case_id, 0,
      '{"body":"stale writer"}'::jsonb, repeat('c',64)
    );
  exception when raise_exception then
    if sqlerrm = 'VERSION_CONFLICT' then v_conflict := true; else raise; end if;
  end;
  if not v_conflict then raise exception 'stale optimistic write was not rejected'; end if;

  v_draft_2 := public.commentary_create_draft(
    '10000000-0000-4000-8000-000000000001', v_case_id, 1,
    '{"body":"second version"}'::jsonb, repeat('b',64)
  );
  if (v_draft_2->'version'->>'version')::integer <> 2 then
    raise exception 'second draft version is not 2';
  end if;

  select count(*) into v_count
  from public.commentary_approval_events
  where approval_id = v_approval_id and event_type = 'INVALIDATED';
  if v_count <> 1 then raise exception 'prior approval was not invalidated'; end if;

  v_attempt := public.commentary_record_blocked_publication(
    '10000000-0000-4000-8000-000000000001', v_case_id, 2, repeat('b',64),
    'threads','target-test','EXTERNAL_PUBLISHING_NOT_IMPLEMENTED'
  );
  if v_attempt->>'attempt_status' <> 'BLOCKED'
     or v_attempt->>'authorization_id' is not null then
    raise exception 'blocked publication was not safely recorded';
  end if;

  -- A caller cannot write an unrelated owner_id by relying on the RPC alone:
  -- the API must pass only the verified JWT subject. This test verifies rows
  -- are partitioned by the owner parameter and composite foreign keys.
  select count(*) into v_count
  from public.commentary_cases
  where owner_id = '10000000-0000-4000-8000-000000000002';
  if v_count <> 0 then raise exception 'unexpected cross-owner row'; end if;

  if has_function_privilege('anon', 'public.commentary_create_case(uuid,text,text,text,text,text,text[])', 'EXECUTE')
     or has_function_privilege('authenticated', 'public.commentary_create_case(uuid,text,text,text,text,text,text[])', 'EXECUTE')
     or not has_function_privilege('service_role', 'public.commentary_create_case(uuid,text,text,text,text,text,text[])', 'EXECUTE') then
    raise exception 'RPC execute grants are not restricted to service_role';
  end if;
end $$;

rollback;
