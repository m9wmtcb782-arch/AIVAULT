-- AIVAULT Autonomous Compute Core - Phase 1
-- Additive only. Does not alter existing compute tables, functions, RLS, or node records.
-- Apply only after review in an isolated/staging database.
begin;

create schema if not exists private;
-- Do not change schema-wide grants: private may contain unrelated existing objects.
grant usage on schema private to service_role;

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

create table private.compute_node_credentials (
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

create table public.compute_task_leases (
  id uuid primary key default gen_random_uuid(),
  assignment_id text not null unique
    references public.compute_mesh_assignments(assignment_id) on delete cascade,
  task_id text not null
    references public.compute_mesh_tasks(task_id) on delete cascade,
  node_id text not null
    references public.compute_node_ownership(node_id) on delete cascade,
  slice_index integer not null default 0 check (slice_index >= 0),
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
  constraint compute_task_leases_assignment_binding_fk
    foreign key (task_id, node_id, slice_index)
    references public.compute_mesh_assignments(task_id, node_id, slice_index)
    on delete cascade,
  check (expires_at > leased_at),
  check (attempt_count <= max_attempts),
  check ((status = 'completed' and completed_at is not null) or status <> 'completed')
);

create index compute_task_leases_expiry_idx
  on public.compute_task_leases(status, expires_at);
create index compute_task_leases_task_idx
  on public.compute_task_leases(task_id, slice_index, status);
create index compute_task_leases_node_idx
  on public.compute_task_leases(node_id, status, expires_at);

-- RLS remains enabled; no direct client policies are created.
alter table public.compute_resource_discovery enable row level security;
alter table public.compute_node_ownership enable row level security;
alter table private.compute_node_credentials enable row level security;
alter table public.compute_node_benchmarks enable row level security;
alter table public.compute_task_leases enable row level security;

revoke all on public.compute_resource_discovery,
  public.compute_node_ownership,
  public.compute_node_benchmarks,
  public.compute_task_leases
  from public, anon, authenticated;
revoke all on private.compute_node_credentials from public, anon, authenticated;

grant select, insert, update, delete on public.compute_resource_discovery,
  public.compute_node_ownership,
  public.compute_node_benchmarks,
  public.compute_task_leases
  to service_role;
grant select, insert, update, delete on private.compute_node_credentials to service_role;

commit;
