-- ANCN V2 atomic task creation + strict idempotency.
-- Proposal only: do not apply to production until reviewed and tested in a non-production project.

begin;

create table if not exists public.ancn_v2_task_requests (
  owner_id text not null,
  idempotency_key text not null,
  payload_hash text not null,
  task_id text not null,
  created_at timestamptz not null default now(),
  primary key (owner_id, idempotency_key),
  unique (task_id),
  constraint ancn_v2_task_requests_key_length check (length(idempotency_key) between 8 and 160),
  constraint ancn_v2_task_requests_hash_length check (length(payload_hash) = 64)
);

alter table public.ancn_v2_task_requests enable row level security;
revoke all on table public.ancn_v2_task_requests from public, anon, authenticated;
grant select, insert, update, delete on table public.ancn_v2_task_requests to service_role;

create or replace function public.ancn_v2_create_task_atomic(
  p_owner_id text,
  p_idempotency_key text,
  p_payload_hash text,
  p_task_id text,
  p_title text,
  p_description text,
  p_agent_ids text[]
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_existing public.ancn_v2_task_requests%rowtype;
  v_inserted integer;
  v_agent_id text;
  v_now timestamptz := now();
begin
  if p_owner_id is null or p_owner_id !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    raise exception 'INVALID_OWNER_ID' using errcode = '22023';
  end if;
  if p_idempotency_key is null or length(p_idempotency_key) not between 8 and 160 then
    raise exception 'INVALID_IDEMPOTENCY_KEY' using errcode = '22023';
  end if;
  if p_payload_hash is null or length(p_payload_hash) <> 64 then
    raise exception 'INVALID_PAYLOAD_HASH' using errcode = '22023';
  end if;
  if p_task_id is null or length(p_task_id) not between 8 and 180 then
    raise exception 'INVALID_TASK_ID' using errcode = '22023';
  end if;
  if p_title is null or length(p_title) > 160 or p_description is null or length(p_description) not between 1 and 12000 then
    raise exception 'INVALID_TASK_CONTENT' using errcode = '22023';
  end if;
  if p_agent_ids is null or cardinality(p_agent_ids) < 1 or cardinality(p_agent_ids) > 10 then
    raise exception 'INVALID_AGENT_COUNT' using errcode = '22023';
  end if;
  if cardinality(p_agent_ids) <> (select count(distinct agent_id) from unnest(p_agent_ids) as u(agent_id)) then
    raise exception 'DUPLICATE_AGENT_IDS' using errcode = '22023';
  end if;

  insert into public.ancn_v2_task_requests(owner_id, idempotency_key, payload_hash, task_id)
  values (p_owner_id, p_idempotency_key, p_payload_hash, p_task_id)
  on conflict (owner_id, idempotency_key) do nothing;

  get diagnostics v_inserted = row_count;

  if v_inserted = 0 then
    select * into v_existing
    from public.ancn_v2_task_requests
    where owner_id = p_owner_id and idempotency_key = p_idempotency_key
    for update;

    if v_existing.payload_hash <> p_payload_hash then
      raise exception 'IDEMPOTENCY_KEY_REUSED_WITH_DIFFERENT_PAYLOAD' using errcode = '22023';
    end if;

    return jsonb_build_object(
      'created', false,
      'task_id', v_existing.task_id,
      'idempotent_replay', true
    );
  end if;

  -- Re-check each agent grant inside the same transaction immediately before writes.
  foreach v_agent_id in array p_agent_ids loop
    if public.aivault_check_agent_execute_access(v_agent_id, p_owner_id::uuid) is not true then
      raise exception 'AGENT_EXECUTION_NOT_AUTHORIZED: %', v_agent_id using errcode = '42501';
    end if;
  end loop;

  insert into public.agent_tasks (
    task_id, title, name, description, owner_id, created_by, status, priority,
    progress, progress_note, created_at, updated_at, last_activity_at
  ) values (
    p_task_id, p_title, p_title, p_description, p_owner_id, p_owner_id, 'RUNNING', 'NORMAL',
    '0%', 'ANCN V2：原子建立任務', v_now, v_now, v_now
  );

  insert into public.agent_subtasks (
    subtask_id, parent_task_id, assigned_agent, status, description, role,
    capability, created_at, updated_at, idempotency_key
  )
  select
    p_task_id || '-' || ordinality::text,
    p_task_id,
    agent_id,
    'READY',
    p_description,
    'worker',
    'chat',
    v_now,
    v_now,
    p_idempotency_key || ':' || agent_id
  from unnest(p_agent_ids) with ordinality as a(agent_id, ordinality);

  insert into public.agent_task_members(task_id, agent_id, assigned_at)
  select p_task_id, agent_id, v_now
  from unnest(p_agent_ids) as a(agent_id);

  return jsonb_build_object(
    'created', true,
    'task_id', p_task_id,
    'idempotent_replay', false,
    'agent_count', cardinality(p_agent_ids)
  );
end;
$function$;

revoke all on function public.ancn_v2_create_task_atomic(text,text,text,text,text,text,text[]) from public, anon, authenticated;
grant execute on function public.ancn_v2_create_task_atomic(text,text,text,text,text,text,text[]) to service_role;

commit;
