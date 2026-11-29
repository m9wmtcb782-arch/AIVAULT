-- Official dataset catalog table national_audit_public_datasets
-- is owned by branch feat/national-audit-datasets. Do not add it here.

-- Tianheng × National Audit Office blind-sim catalog (Base 1, file only).
-- DO NOT APPLY THIS MIGRATION TO THE PRODUCTION PROJECT.
-- Official PDFs and other large source files must stay in
-- data/national-audit/raw (or object storage) and must never be stored in Postgres.

-- Catalog of public official datasets actually downloaded into the repository.
create table if not exists public.tianheng_blind_sim_datasets (
  id text primary key,
  name text not null,
  agency text not null,
  official_url text not null,
  official_page text,
  period text,
  downloaded_at timestamptz,
  original_filename text not null,
  format text not null,
  sha256 text not null check (char_length(sha256) = 64),
  category text,
  parseable boolean not null default false,
  simulated boolean not null default false,
  version text not null,
  raw_storage_path text not null,
  parsed_storage_path text,
  bytes bigint,
  notes text,
  created_at timestamptz not null default now()
);

comment on table public.tianheng_blind_sim_datasets is
  'Metadata only. Raw official files live outside Postgres.';

create table if not exists public.tianheng_blind_sim_reports (
  sha256 text primary key check (char_length(sha256) = 64),
  report_no text not null,
  data_version text not null,
  generated_at timestamptz not null,
  nao_origin text,
  nao_is_test_fixture boolean not null default true,
  tianheng_finding_count integer,
  metrics jsonb,
  json_storage_path text not null,
  pdf_storage_path text not null,
  created_at timestamptz not null default now()
);

comment on table public.tianheng_blind_sim_reports is
  'Blind-sim report index. PDF/JSON bodies are stored as files, not as bytea.';

alter table public.tianheng_blind_sim_datasets enable row level security;
alter table public.tianheng_blind_sim_reports enable row level security;

-- No public policies on purpose. Access is granted only after an explicit
-- later review; this file must not be applied to production in this PR.
