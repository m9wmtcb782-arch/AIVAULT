-- national_audit_public_datasets：審計部／政府開放資料官方原始檔清冊與解析列
-- 提案檔（PROPOSED）。未在正式資料庫（Base1）執行；需人工審閱後才可套用。
-- 只新增資料表，不修改既有物件。回滾檔：supabase/rollbacks/20261129120000_national_audit_public_datasets_rollback.sql

create table if not exists public.national_audit_public_datasets (
  id              text primary key,                 -- manifest datasets[].id
  name            text not null,
  agency          text not null,
  category        text not null check (category in (
                    'central_final_accounts','local_final_accounts','audit_statistics',
                    'audit_reports','special_budget','historical_audit_findings')),
  fiscal_year     text,
  official_url    text,
  official_page   text,
  filename        text not null,
  format          text not null,
  size_bytes      bigint,
  sha256          text check (sha256 is null or sha256 ~ '^[0-9a-f]{64}$'),
  downloaded_at   timestamptz,
  parse_status    text not null check (parse_status in ('ok','text_verified','FAILED','BLOCKED')),
  parsed_record_count integer,
  version         text not null,
  committed_to_git boolean,
  notes           text,
  created_at      timestamptz not null default now()
);

create table if not exists public.national_audit_parsed_rows (
  id               bigint generated always as identity primary key,
  dataset_id       text not null references public.national_audit_public_datasets(id) on delete cascade,
  fiscal_year      text not null,
  agency           text not null,
  account          text not null,
  budget           numeric,          -- 官方表無此欄時為 NULL，不得補值
  final_realized   numeric,
  audited          numeric,
  audit_adjustment numeric,
  unit             text,
  source_sha256    text not null check (source_sha256 ~ '^[0-9a-f]{64}$'),
  category         text,
  extra            jsonb not null default '{}'::jsonb,  -- table_title、row_label、adjustment_breakdown 等追溯欄
  created_at       timestamptz not null default now()
);

create index if not exists national_audit_parsed_rows_dataset_idx on public.national_audit_parsed_rows (dataset_id);
create index if not exists national_audit_parsed_rows_year_agency_idx on public.national_audit_parsed_rows (fiscal_year, agency);
create index if not exists national_audit_parsed_rows_sha_idx on public.national_audit_parsed_rows (source_sha256);

-- 公開官方資料：允許匿名唯讀；寫入僅限 service_role（RLS 下 anon/authenticated 無寫入政策）
alter table public.national_audit_public_datasets enable row level security;
alter table public.national_audit_parsed_rows enable row level security;

drop policy if exists national_audit_public_datasets_read on public.national_audit_public_datasets;
create policy national_audit_public_datasets_read on public.national_audit_public_datasets
  for select to anon, authenticated using (true);

drop policy if exists national_audit_parsed_rows_read on public.national_audit_parsed_rows;
create policy national_audit_parsed_rows_read on public.national_audit_parsed_rows
  for select to anon, authenticated using (true);

revoke insert, update, delete on public.national_audit_public_datasets from anon, authenticated;
revoke insert, update, delete on public.national_audit_parsed_rows from anon, authenticated;
