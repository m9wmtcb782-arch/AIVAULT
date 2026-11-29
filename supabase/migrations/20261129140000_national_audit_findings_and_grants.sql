-- Additive follow-up to 20261129120000_national_audit_public_datasets.sql
-- Official 84-case findings baseline (separate table; not mixed into parsed rows).
-- No large binaries. Grants allow Data API public read-only.

create table if not exists public.national_audit_official_findings (
  subject_key     text primary key,
  fiscal_year     text,
  agency          text,
  account         text,
  direction       text,
  focus_area      text,
  title           text,
  finding_text    text,
  page            text,
  source_sha256   text check (source_sha256 is null or source_sha256 ~ '^[0-9a-f]{64}$'),
  official_url    text,
  original_filename text,
  anomaly         boolean,
  extra           jsonb not null default '{}'::jsonb,
  created_at      timestamptz not null default now()
);

create index if not exists national_audit_official_findings_year_idx
  on public.national_audit_official_findings (fiscal_year);

comment on table public.national_audit_official_findings is
  'Official audit-opinion baseline (84 cases). Used only after Tianheng reasoning. Not raw PDFs.';

alter table public.national_audit_official_findings enable row level security;

drop policy if exists national_audit_official_findings_read on public.national_audit_official_findings;
create policy national_audit_official_findings_read on public.national_audit_official_findings
  for select to anon, authenticated using (true);

revoke insert, update, delete on public.national_audit_official_findings from anon, authenticated;

grant usage on schema public to anon, authenticated;
grant select on public.national_audit_public_datasets to anon, authenticated;
grant select on public.national_audit_parsed_rows to anon, authenticated;
grant select on public.national_audit_official_findings to anon, authenticated;

create or replace function public.national_audit_fiscal_years()
returns table(fiscal_year text)
language sql
stable
security invoker
set search_path = public
as $$
  select distinct r.fiscal_year
  from public.national_audit_parsed_rows r
  where r.fiscal_year ~ '^\d{2,3}$'
  order by r.fiscal_year;
$$;

comment on function public.national_audit_fiscal_years() is
  'Distinct clean ROC fiscal years present in official parsed rows.';

grant execute on function public.national_audit_fiscal_years() to anon, authenticated;
