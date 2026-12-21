-- PROPOSAL ONLY — DO NOT APPLY TO ANY DATABASE.
-- AIVAULT AI Current Affairs Commentary: isolated schema proposal v1.
-- Target: Supabase/PostgreSQL. No production execution is authorized by this file.
-- All writes are intended to pass through authenticated server-side API handlers.
-- The API derives owner_id from the verified JWT; never trust client-supplied owner_id.
-- No external platform credentials or access tokens are stored in these tables.

begin;

create table if not exists public.commentary_cases (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  idempotency_key text not null,
  mode text not null check (mode in ('autonomous', 'user_directed')),
  topic text not null check (topic in (
    '法律與司法','政府施政','財政與預算','教育政策','國際新聞','社會事件','科技與人工智慧'
  )),
  title text not null check (char_length(title) between 1 and 300),
  instruction text not null default '' check (char_length(instruction) <= 12000),
  status text not null default 'RECEIVED' check (status in (
    'RECEIVED','NEEDS_SOURCE_REVIEW','IN_RESEARCH','DRAFT_READY','AWAITING_APPROVAL',
    'APPROVED','PUBLISHING','PUBLISHED','REJECTED','FAILED','CLOSED'
  )),
  publication_mode text not null default 'approval' check (publication_mode = 'approval'),
  external_publication_allowed boolean not null default false check (external_publication_allowed = false),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (owner_id, idempotency_key),
  unique (id, owner_id)
);

create table if not exists public.commentary_sources (
  id uuid primary key default gen_random_uuid(),
  case_id uuid not null,
  owner_id uuid not null,
  source_url text not null check (source_url ~ '^https://'),
  canonical_url text,
  publisher text,
  title text,
  published_at timestamptz,
  fetched_at timestamptz,
  fetch_status text not null default 'PENDING' check (fetch_status in ('PENDING','FETCHED','BLOCKED','FAILED','NOT_ACCESSIBLE')),
  content_sha256 text check (content_sha256 is null or content_sha256 ~ '^[0-9a-f]{64}$'),
  excerpt text check (excerpt is null or char_length(excerpt) <= 12000),
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  foreign key (case_id, owner_id) references public.commentary_cases(id, owner_id) on delete cascade,
  unique (id, case_id, owner_id)
);

create table if not exists public.commentary_claims (
  id uuid primary key default gen_random_uuid(),
  case_id uuid not null,
  owner_id uuid not null,
  claim_text text not null check (char_length(claim_text) between 1 and 8000),
  claim_kind text not null check (claim_kind in ('FACTUAL','LEGAL','NUMERICAL','CAUSAL','OPINION','PREDICTION')),
  verification_status text not null default 'NOT_VERIFIED' check (verification_status in ('CONFIRMED','CONTRADICTED','NOT_VERIFIED','REQUIRES_REVIEW')),
  adjudication_note text,
  created_at timestamptz not null default now(),
  foreign key (case_id, owner_id) references public.commentary_cases(id, owner_id) on delete cascade,
  unique (id, case_id, owner_id)
);

create table if not exists public.commentary_evidence (
  id uuid primary key default gen_random_uuid(),
  case_id uuid not null,
  owner_id uuid not null,
  claim_id uuid not null,
  source_id uuid not null,
  relation text not null check (relation in ('SUPPORTS','CONTRADICTS','CONTEXT')),
  excerpt text check (excerpt is null or char_length(excerpt) <= 12000),
  reviewer_note text,
  created_at timestamptz not null default now(),
  foreign key (case_id, owner_id) references public.commentary_cases(id, owner_id) on delete cascade,
  foreign key (claim_id, case_id, owner_id) references public.commentary_claims(id, case_id, owner_id) on delete cascade,
  foreign key (source_id, case_id, owner_id) references public.commentary_sources(id, case_id, owner_id) on delete cascade,
  unique (claim_id, source_id, relation)
);

create table if not exists public.commentary_role_runs (
  id uuid primary key default gen_random_uuid(),
  case_id uuid not null,
  owner_id uuid not null,
  role_key text not null check (role_key in (
    'LEGAL_JUDICIAL','GOVERNMENT_POLICY','PUBLIC_FINANCE','FACT_CHECK','COUNTERARGUMENT','EDITORIAL_SYNTHESIS'
  )),
  provider text,
  model text,
  execution_status text not null default 'NOT_STARTED' check (execution_status in (
    'NOT_STARTED','RUNNING','SUCCEEDED','FAILED','MODEL_UNAVAILABLE','ROUTE_MISMATCH','REQUIRES_REVIEW'
  )),
  output jsonb not null default '{}'::jsonb,
  evidence_refs jsonb not null default '[]'::jsonb,
  started_at timestamptz,
  completed_at timestamptz,
  created_at timestamptz not null default now(),
  foreign key (case_id, owner_id) references public.commentary_cases(id, owner_id) on delete cascade
);

create table if not exists public.commentary_drafts (
  id uuid primary key default gen_random_uuid(),
  case_id uuid not null,
  owner_id uuid not null,
  current_version integer not null default 0 check (current_version >= 0),
  current_content_sha256 text check (current_content_sha256 is null or current_content_sha256 ~ '^[0-9a-f]{64}$'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (case_id, owner_id) references public.commentary_cases(id, owner_id) on delete cascade,
  unique (id, case_id, owner_id)
);

create table if not exists public.commentary_draft_versions (
  id uuid primary key default gen_random_uuid(),
  draft_id uuid not null,
  case_id uuid not null,
  owner_id uuid not null,
  version integer not null check (version > 0),
  content_sha256 text not null check (content_sha256 ~ '^[0-9a-f]{64}$'),
  content jsonb not null,
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  foreign key (draft_id, case_id, owner_id) references public.commentary_drafts(id, case_id, owner_id) on delete cascade,
  foreign key (case_id, owner_id) references public.commentary_cases(id, owner_id) on delete cascade,
  unique (draft_id, version),
  unique (id, draft_id, case_id, owner_id),
  unique (id, case_id, owner_id),
  unique (id, draft_id, case_id, owner_id, version, content_sha256)
);

create table if not exists public.commentary_approvals (
  id uuid primary key default gen_random_uuid(),
  draft_id uuid not null,
  draft_version_id uuid not null,
  case_id uuid not null,
  owner_id uuid not null,
  version integer not null check (version > 0),
  content_sha256 text not null check (content_sha256 ~ '^[0-9a-f]{64}$'),
  approver_id uuid not null references auth.users(id),
  approval_status text not null default 'APPROVED' check (approval_status = 'APPROVED'),
  approved_at timestamptz not null default now(),
  foreign key (draft_id, case_id, owner_id) references public.commentary_drafts(id, case_id, owner_id) on delete cascade,
  foreign key (draft_version_id, draft_id, case_id, owner_id, version, content_sha256) references public.commentary_draft_versions(id, draft_id, case_id, owner_id, version, content_sha256) on delete cascade,
  foreign key (case_id, owner_id) references public.commentary_cases(id, owner_id) on delete cascade,
  unique (id, case_id, owner_id)
);

create table if not exists public.commentary_approval_events (
  id uuid primary key default gen_random_uuid(),
  approval_id uuid not null references public.commentary_approvals(id) on delete cascade,
  case_id uuid not null,
  owner_id uuid not null,
  event_type text not null check (event_type in ('REVOKED','INVALIDATED')),
  actor_id uuid references auth.users(id),
  reason text,
  occurred_at timestamptz not null default now(),
  foreign key (case_id, owner_id) references public.commentary_cases(id, owner_id) on delete cascade,
  foreign key (approval_id, case_id, owner_id) references public.commentary_approvals(id, case_id, owner_id)
);

create table if not exists public.commentary_publication_authorizations (
  id uuid primary key default gen_random_uuid(),
  case_id uuid not null,
  owner_id uuid not null,
  platform text not null,
  external_account_ref text not null,
  scopes text[] not null default '{}',
  authorization_status text not null check (authorization_status in ('ACTIVE','REVOKED','EXPIRED','PENDING')),
  authorized_at timestamptz,
  expires_at timestamptz,
  revoked_at timestamptz,
  created_at timestamptz not null default now(),
  foreign key (case_id, owner_id) references public.commentary_cases(id, owner_id) on delete cascade,
  unique (id, case_id, owner_id)
);

create table if not exists public.commentary_publication_attempts (
  id uuid primary key default gen_random_uuid(),
  case_id uuid not null,
  owner_id uuid not null,
  draft_version_id uuid not null,
  authorization_id uuid not null,
  platform text not null,
  target_ref text not null,
  attempt_status text not null check (attempt_status in ('BLOCKED','QUEUED','SUCCEEDED','FAILED')),
  platform_response_ref text,
  attempted_at timestamptz not null default now(),
  result_metadata jsonb not null default '{}'::jsonb,
  foreign key (case_id, owner_id) references public.commentary_cases(id, owner_id) on delete cascade,
  foreign key (draft_version_id, case_id, owner_id) references public.commentary_draft_versions(id, case_id, owner_id),
  foreign key (authorization_id, case_id, owner_id) references public.commentary_publication_authorizations(id, case_id, owner_id)
);

create table if not exists public.commentary_audit_events (
  id uuid primary key default gen_random_uuid(),
  case_id uuid not null,
  owner_id uuid not null,
  actor_id uuid references auth.users(id),
  event_type text not null,
  event_payload jsonb not null default '{}'::jsonb,
  occurred_at timestamptz not null default now(),
  foreign key (case_id, owner_id) references public.commentary_cases(id, owner_id) on delete cascade
);

-- RLS: owner can read only their own rows. All writes go through trusted server handlers.
do $$
declare t text;
begin
  foreach t in array array[
    'commentary_cases','commentary_sources','commentary_claims','commentary_evidence',
    'commentary_role_runs','commentary_drafts','commentary_draft_versions','commentary_approvals',
    'commentary_approval_events','commentary_publication_authorizations','commentary_publication_attempts','commentary_audit_events'
  ] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on table public.%I from anon, authenticated', t);
    execute format('grant select on table public.%I to authenticated', t);
    execute format(
      'create policy %I on public.%I for select to authenticated using (owner_id = (select auth.uid()))',
      t || '_owner_select', t
    );
  end loop;
end $$;

-- Append-only records: even privileged application code must create a new event/version
-- rather than silently rewriting history. Table owners/superusers can still bypass triggers.
create or replace function public.commentary_reject_mutation()
returns trigger
language plpgsql
as $$
begin
  raise exception 'append-only commentary record: UPDATE and DELETE are prohibited';
end;
$$;

revoke all on function public.commentary_reject_mutation() from public, anon, authenticated;

create trigger commentary_draft_versions_append_only
before update or delete on public.commentary_draft_versions
for each row execute function public.commentary_reject_mutation();

create trigger commentary_approvals_append_only
before update or delete on public.commentary_approvals
for each row execute function public.commentary_reject_mutation();

create trigger commentary_approval_events_append_only
before update or delete on public.commentary_approval_events
for each row execute function public.commentary_reject_mutation();

create trigger commentary_publication_attempts_append_only
before update or delete on public.commentary_publication_attempts
for each row execute function public.commentary_reject_mutation();

create trigger commentary_audit_events_append_only
before update or delete on public.commentary_audit_events
for each row execute function public.commentary_reject_mutation();

comment on table public.commentary_cases is 'PROPOSAL ONLY. Owner-scoped commentary cases; writes via trusted server API only.';
comment on table public.commentary_draft_versions is 'PROPOSAL ONLY. Append-only immutable draft versions; approval binds exact version and SHA-256.';
comment on table public.commentary_approvals is 'PROPOSAL ONLY. Append-only approvals bound to exact draft version and content hash.';
comment on table public.commentary_approval_events is 'PROPOSAL ONLY. Append-only approval revocation/invalidation events.';
comment on table public.commentary_audit_events is 'PROPOSAL ONLY. Append-only audit history.';

rollback;
-- The final ROLLBACK is intentional: this document is a review artifact, not an executable migration.
