-- DESIGN PROPOSAL ONLY — NOT A DEPLOYED SUPABASE MIGRATION.
-- Dark Star owner binding v1.
-- Purpose: establish an explicit Auth-user -> Dark Star principal binding.
-- Do not move this file into supabase/migrations or apply it until owner approval
-- and isolated PostgreSQL validation are complete.

begin;

create table public.dark_star_runtime_owner_bindings (
  id uuid primary key default gen_random_uuid(),
  agent_id text not null default 'technical-dark-star'
    check (agent_id = 'technical-dark-star'),
  owner_user_id uuid not null references auth.users(id) on delete restrict,
  status text not null default 'pending'
    check (status in ('pending', 'active', 'revoked')),
  granted_scopes text[] not null default array['tool:status.read']::text[],
  created_at timestamptz not null default now(),
  created_by uuid references auth.users(id) on delete set null,
  approved_at timestamptz,
  approved_by uuid references auth.users(id) on delete restrict,
  revoked_at timestamptz,
  revoked_by uuid references auth.users(id) on delete set null,
  reason text,
  constraint dark_star_owner_binding_unique unique (agent_id, owner_user_id),
  constraint dark_star_owner_scopes_allowlist check (
    cardinality(granted_scopes) between 1 and 2
    and granted_scopes <@ array['tool:status.read', 'tool:memory.read']::text[]
  ),
  constraint dark_star_owner_active_requires_approval check (
    status <> 'active' or (approved_at is not null and approved_by is not null)
  ),
  constraint dark_star_owner_revoked_requires_timestamp check (
    status <> 'revoked' or revoked_at is not null
  )
);

create index dark_star_owner_bindings_lookup_idx
  on public.dark_star_runtime_owner_bindings (owner_user_id, agent_id, status);

alter table public.dark_star_runtime_owner_bindings enable row level security;

-- No anon/authenticated policies or grants. Only a verified server-side broker
-- using the service role may access this table; the broker must still call
-- Supabase Auth getUser(token) and enforce owner_user_id = verified user.id.
revoke all on table public.dark_star_runtime_owner_bindings from public, anon, authenticated;
grant select, insert, update on table public.dark_star_runtime_owner_bindings to service_role;

commit;
