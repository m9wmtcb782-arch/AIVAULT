-- AIVAULT Autonomous Compute Core - Phase 1
-- Additive only. Does not alter existing compute tables, functions, RLS, or node records.
-- Apply only after review in an isolated/staging database.
begin;

create table public.compute_resource_discovery (
  id uuid primary key default gen_random_uuid(),
  source_kind text not null check (source_kind in ('self_hosted','volunteer_node','free_cloud','open_compute','unknown')),
  provider text,
  source_url text,
  region text,
  accelerator jsonb not null default '{}'::jsonb check (jsonb_typeof(accelerator) = 'object'),
  cpu_threads integer check (cpu_threads is null or cpu_threads >= 0),
  ram_gb numeric(12,2) check (ram_gb is null or ram_gb >= 0),
  vram_gb numeric(12,2) check (vram_gb is null or vram_gb >= 0),
  storage_gb numeric(12,2) check (storage_gb is null or storage_gb >= 0),
  cost_class text not null default 'unknown' check (cost_class in ('free','paid','trial','unknown')),
  estimated_cost_usd numeric(12,4) check (estimated_cost_usd is null or estimated_cost_usd >= 0),
  terms_url text,
  status text not null default 'discovered' check (status in ('discovered','verified','rejected','expired')),
  verification_notes text,
  last_verified_at timestamptz,
  expires_at timestamptz,
  metadata jsonb not null default '{}'::jsonb check (jsonb_typeof(metadata) = 'object'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index compute_resource_discovery_status_idx
  on public.compute_resource_discovery(status, cost_class, last_verified_at desc);
create index compute_resource_discovery_provider_idx
  on public.compute_resource_discovery(provider);

create table public.compute_node_ownership (
  node_id text primary key references public.compute_mesh_nodes(node_id) on delete cascade,
  owner_user_id uuid not null references auth.users(id) on delete cascade,
  authorization_status text not null default 'pending'
    check (authorization_status in ('pending','consented','enrolled','suspended','revoked')),
  consented_at timestamptz,
  consent_version text,
  authorized_task_classes text[] not null default '{}',
  max_cpu_percent numeric(5,2) not null default 0
    check (max_cpu_percent >= 0 and max_cpu_percent <= 100),
  max_gpu_percent numeric(5,2) not null default 0
    check (max_gpu_percent >= 0 and max_gpu_percent <= 100),
  max_runtime_seconds integer not null default 0 check (max_runtime_seconds >= 0),
  max_storage_gb numeric(12,2) not null default 0 check (max_storage_gb >= 0),
  allow_public_network boolean not null default false,
  revoked_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (
    (authorization_status in ('pending','consented','enrolled','suspended') and revoked_at is null)
    or (authorization_status = 'revoked' and revoked_at is not null)
  ),
  check (authorization_status not in ('consented','enrolled') or (consented_at is not null and consent_version is not null))
);

create index compute_node_ownership_owner_idx
  on public.compute_node_ownership(owner_user_id, authorization_status);

-- Public-schema placement is required for PostgREST access by the server-side service-role client.
-- RLS is enabled and no client role receives table privileges.
create table public.compute_node_credentials (
  node_id text primary key references public.compute_node_ownership(node_id) on delete cascade,
  token_hash text not null unique check (token_hash ~ '^[0-9a-f]{64}$'),
  created_at timestamptz not null default now(),
  rotated_at timestamptz,
  revoked_at timestamptz
);

create table public.compute_node_benchmarks (
  id uuid primary key default gen_random_uuid(),
  node_id text not null references public.compute_node_ownership(node_id) on delete cascade,
  benchmark_version text not null,
  benchmark_kind text not null check (benchmark_kind in ('cpu','gpu','memory','network','model_inference','multimodal')),
  model_id text,
  duration_ms bigint check (duration_ms is null or duration_ms >= 0),
  tokens_per_second numeric(14,4) check (tokens_per_second is null or tokens_per_second >= 0),
  latency_ms numeric(14,4) check (latency_ms is null or latency_ms >= 0),
  measured_capabilities jsonb not null default '{}'::jsonb
    check (jsonb_typeof(measured_capabilities) = 'object'),
  passed boolean not null,
  measured_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);

create index compute_node_benchmarks_node_time_idx
  on public.compute_node_benchmarks(node_id, measured_at desc);
create index compute_node_benchmarks_kind_idx
  on public.compute_node_benchmarks(benchmark_kind, passed, measured_at desc);

-- A lease references exactly one assignment. Task/node/slice are read from
-- compute_mesh_assignments, never duplicated here, preventing mismatched bindings.
create table public.compute_task_leases (
  id uuid primary key default gen_random_uuid(),
  assignment_id text not null unique
    references public.compute_mesh_assignments(assignment_id) on delete cascade,
  lease_token_hash text not null unique check (lease_token_hash ~ '^[0-9a-f]{64}$'),
  status text not null default 'leased'
    check (status in ('leased','running','completed','failed','expired','cancelled')),
  attempt_count integer not null default 1 check (attempt_count >= 1),
  max_attempts integer not null default 3 check (max_attempts >= 1),
  leased_at timestamptz not null default now(),
  heartbeat_at timestamptz,
  expires_at timestamptz not null,
  checkpoint_ref text,
  last_error_code text,
  completed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (expires_at > leased_at),
  check (attempt_count <= max_attempts),
  check ((status = 'completed' and completed_at is not null) or status <> 'completed')
);

create index compute_task_leases_expiry_idx
  on public.compute_task_leases(status, expires_at);
create index compute_task_leases_assignment_idx
  on public.compute_task_leases(assignment_id, status);

-- RLS remains enabled; no direct client policies are created.
alter table public.compute_resource_discovery enable row level security;
alter table public.compute_node_ownership enable row level security;
alter table public.compute_node_credentials enable row level security;
alter table public.compute_node_benchmarks enable row level security;
alter table public.compute_task_leases enable row level security;

revoke all on public.compute_resource_discovery,
  public.compute_node_ownership,
  public.compute_node_benchmarks,
  public.compute_task_leases
  from public, anon, authenticated;
revoke all on public.compute_node_credentials from public, anon, authenticated;

grant select, insert, update, delete on public.compute_resource_discovery,
  public.compute_node_ownership,
  public.compute_node_benchmarks,
  public.compute_task_leases
  to service_role;
grant select, insert, update, delete on public.compute_node_credentials to service_role;

-- Atomic lease claim: the caller must authenticate the node before invoking this
-- SECURITY INVOKER function with the service-role backend client.
-- Only explicitly assigned, benchmarked, consent-scoped compute test workloads
-- are eligible. Task payloads are intentionally not returned by this v1 RPC.
create or replace function public.claim_compute_assignment_lease_v1(
  p_node_id text,
  p_assignment_id text,
  p_lease_token_hash text,
  p_lease_seconds integer default 60
)
returns jsonb
language plpgsql
security invoker
set search_path = pg_catalog, public
as $$
declare
  v_assignment public.compute_mesh_assignments%rowtype;
  v_task public.compute_mesh_tasks%rowtype;
  v_node public.compute_mesh_nodes%rowtype;
  v_ownership public.compute_node_ownership%rowtype;
  v_lease public.compute_task_leases%rowtype;
  v_task_class text;
  v_now timestamptz := clock_timestamp();
  v_expires timestamptz;
  v_attempt integer;
begin
  if p_node_id is null or length(p_node_id) < 1 or length(p_node_id) > 128
     or p_assignment_id is null or length(p_assignment_id) < 1 or length(p_assignment_id) > 128
     or p_lease_token_hash is null or p_lease_token_hash !~ '^[0-9a-f]{64}$'
     or p_lease_seconds is null or p_lease_seconds < 15 or p_lease_seconds > 300 then
    return jsonb_build_object('success', false, 'error', 'INVALID_LEASE_REQUEST');
  end if;

  -- Lock assignment first. Concurrent claims for the same assignment serialize here.
  select * into v_assignment
  from public.compute_mesh_assignments
  where assignment_id = p_assignment_id
  for update;
  if not found or v_assignment.node_id <> p_node_id then
    return jsonb_build_object('success', false, 'error', 'ASSIGNMENT_NOT_OWNED');
  end if;
  if v_assignment.status not in ('ASSIGNED', 'RUNNING') then
    return jsonb_build_object('success', false, 'error', 'ASSIGNMENT_NOT_CLAIMABLE');
  end if;

  select * into v_task
  from public.compute_mesh_tasks
  where task_id = v_assignment.task_id
  for update;
  if not found or v_task.status not in ('WAITING', 'QUEUED', 'RUNNING') then
    return jsonb_build_object('success', false, 'error', 'TASK_NOT_CLAIMABLE');
  end if;

  v_task_class := case
    when v_task.type = 'cpu-u32-mix' then 'cpu_benchmark'
    when v_task.type in ('gpu-u32-mix', 'webgpu_compute', 'webgpu-compute') then 'gpu_benchmark'
    else null
  end;
  if v_task_class is null then
    return jsonb_build_object('success', false, 'error', 'TASK_TYPE_NOT_ALLOWLISTED');
  end if;

  select * into v_node
  from public.compute_mesh_nodes
  where node_id = p_node_id
  for update;
  if not found or v_node.status <> 'READY' or v_node.available is not true
     or v_node.last_seen is null or v_node.last_seen < v_now - interval '2 minutes' then
    return jsonb_build_object('success', false, 'error', 'NODE_NOT_DISPATCHABLE');
  end if;

  select * into v_ownership
  from public.compute_node_ownership
  where node_id = p_node_id
  for update;
  if not found or v_ownership.authorization_status <> 'enrolled'
     or not (v_ownership.authorized_task_classes @> array[v_task_class]::text[]) then
    return jsonb_build_object('success', false, 'error', 'NODE_SCOPE_NOT_AUTHORIZED');
  end if;

  if not exists (
    select 1 from public.compute_node_benchmarks b
    where b.node_id = p_node_id
      and b.benchmark_kind = case when v_task_class = 'cpu_benchmark' then 'cpu' else 'gpu' end
      and b.passed is true
      and b.measured_at >= v_now - interval '7 days'
  ) then
    return jsonb_build_object('success', false, 'error', 'FRESH_BENCHMARK_REQUIRED');
  end if;

  select * into v_lease
  from public.compute_task_leases
  where assignment_id = p_assignment_id
  for update;

  v_expires := v_now + make_interval(secs => p_lease_seconds);
  if found then
    if v_lease.status in ('completed', 'cancelled') then
      return jsonb_build_object('success', false, 'error', 'LEASE_TERMINAL');
    end if;
    if v_lease.expires_at > v_now and v_lease.status in ('leased', 'running') then
      return jsonb_build_object('success', false, 'error', 'LEASE_ALREADY_ACTIVE');
    end if;
    if v_lease.attempt_count >= v_lease.max_attempts then
      return jsonb_build_object('success', false, 'error', 'MAX_ATTEMPTS_REACHED');
    end if;
    v_attempt := v_lease.attempt_count + 1;
    update public.compute_task_leases
    set lease_token_hash = p_lease_token_hash,
        status = 'leased',
        attempt_count = v_attempt,
        leased_at = v_now,
        heartbeat_at = null,
        expires_at = v_expires,
        checkpoint_ref = null,
        last_error_code = null,
        completed_at = null,
        updated_at = v_now
    where assignment_id = p_assignment_id;
  else
    v_attempt := 1;
    insert into public.compute_task_leases (
      assignment_id, lease_token_hash, status, attempt_count,
      max_attempts, leased_at, expires_at, created_at, updated_at
    ) values (
      p_assignment_id, p_lease_token_hash, 'leased', 1, 3,
      v_now, v_expires, v_now, v_now
    );
  end if;

  update public.compute_mesh_assignments
  set status = 'RUNNING', updated_at = v_now
  where assignment_id = p_assignment_id;

  update public.compute_mesh_tasks
  set status = 'RUNNING', updated_at = v_now
  where task_id = v_task.task_id;

  return jsonb_build_object(
    'success', true,
    'assignment_id', p_assignment_id,
    'task_id', v_task.task_id,
    'node_id', p_node_id,
    'task_type', v_task.type,
    'task_class', v_task_class,
    'attempt_count', v_attempt,
    'expires_at', v_expires,
    'payload_released', false
  );
end;
$$;

revoke all on function public.claim_compute_assignment_lease_v1(text, text, text, integer)
  from public, anon, authenticated;
grant execute on function public.claim_compute_assignment_lease_v1(text, text, text, integer)
  to service_role;

commit;
