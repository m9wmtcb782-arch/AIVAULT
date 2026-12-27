-- Dark Star LINE sticker engine: isolated owner-scoped metadata.
-- Rollback: DROP TABLE public.aivault_sticker_frames;
--           DROP TABLE public.aivault_sticker_jobs;
--           DROP TABLE public.aivault_sticker_projects;
-- Storage bucket/files are intentionally not dropped by rollback.

create table if not exists public.aivault_sticker_projects (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  name text not null check (char_length(name) between 1 and 100),
  style_prompt text not null default '',
  character_profile jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.aivault_sticker_jobs (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  project_id uuid references public.aivault_sticker_projects(id) on delete set null,
  title text not null default 'Untitled sticker',
  prompt text not null check (char_length(prompt) between 1 and 12000),
  status text not null default 'draft'
    check (status in ('draft','collecting_frames','ready_to_render','rendering','completed','failed')),
  frame_count integer not null check (frame_count between 5 and 20),
  width integer not null check (width between 1 and 320),
  height integer not null check (height between 1 and 270),
  frame_delay_ms integer not null check (frame_delay_ms between 20 and 1000),
  loop_count integer not null check (loop_count between 1 and 4),
  output_path text,
  output_bytes bigint,
  validation jsonb not null default '{}'::jsonb,
  metadata jsonb not null default '{}'::jsonb,
  error_code text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (frame_count * frame_delay_ms * loop_count <= 4000)
);

create table if not exists public.aivault_sticker_frames (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  job_id uuid not null references public.aivault_sticker_jobs(id) on delete cascade,
  frame_index integer not null check (frame_index between 0 and 19),
  storage_path text not null unique,
  width integer not null check (width between 1 and 320),
  height integer not null check (height between 1 and 270),
  sha256 text not null check (sha256 ~ '^[0-9a-f]{64}$'),
  created_at timestamptz not null default now(),
  unique (job_id, frame_index)
);

create index if not exists aivault_sticker_projects_owner_created_idx
  on public.aivault_sticker_projects(owner_id, created_at desc);
create index if not exists aivault_sticker_jobs_owner_created_idx
  on public.aivault_sticker_jobs(owner_id, created_at desc);
create index if not exists aivault_sticker_jobs_project_idx
  on public.aivault_sticker_jobs(project_id, created_at desc);
create index if not exists aivault_sticker_frames_job_idx
  on public.aivault_sticker_frames(job_id, frame_index);

alter table public.aivault_sticker_projects enable row level security;
alter table public.aivault_sticker_jobs enable row level security;
alter table public.aivault_sticker_frames enable row level security;

drop policy if exists "sticker_projects_owner_read" on public.aivault_sticker_projects;
create policy "sticker_projects_owner_read" on public.aivault_sticker_projects
  for select to authenticated using ((select auth.uid()) = owner_id);

drop policy if exists "sticker_jobs_owner_read" on public.aivault_sticker_jobs;
create policy "sticker_jobs_owner_read" on public.aivault_sticker_jobs
  for select to authenticated using ((select auth.uid()) = owner_id);

drop policy if exists "sticker_frames_owner_read" on public.aivault_sticker_frames;
create policy "sticker_frames_owner_read" on public.aivault_sticker_frames
  for select to authenticated using ((select auth.uid()) = owner_id);

revoke all on public.aivault_sticker_projects from anon;
revoke all on public.aivault_sticker_jobs from anon;
revoke all on public.aivault_sticker_frames from anon;
grant select on public.aivault_sticker_projects to authenticated;
grant select on public.aivault_sticker_jobs to authenticated;
grant select on public.aivault_sticker_frames to authenticated;
