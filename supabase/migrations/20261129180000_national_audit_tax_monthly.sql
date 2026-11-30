-- national_audit_tax_monthly：財政部 i2401 按月賦稅實徵淨額（稅目別、會計年度別）
-- 提案檔（PROPOSED）。未在正式資料庫（Base1）執行；需人工審閱後才可套用。
-- 只新增資料表，不修改既有物件。回滾檔：supabase/rollbacks/20261129180000_national_audit_tax_monthly_rollback.sql
create table if not exists public.national_audit_tax_monthly (
  id                  bigint generated always as identity primary key,
  dataset_id          text not null references public.national_audit_public_datasets(id) on delete cascade,
  fiscal_year         integer not null check (fiscal_year between 47 and 200),  -- 民國年
  month               integer not null check (month between 1 and 12),
  tax_item            text not null,
  actual_net_thousand numeric not null,   -- 官方「－」不入表，不補 0
  source_sha256       text not null check (source_sha256 ~ '^[0-9a-f]{64}$'),
  created_at          timestamptz not null default now(),
  unique (dataset_id, fiscal_year, month, tax_item)
);
create index if not exists national_audit_tax_monthly_item_idx on public.national_audit_tax_monthly (tax_item, fiscal_year, month);
alter table public.national_audit_tax_monthly enable row level security;
drop policy if exists national_audit_tax_monthly_read on public.national_audit_tax_monthly;
create policy national_audit_tax_monthly_read on public.national_audit_tax_monthly for select to anon, authenticated using (true);
