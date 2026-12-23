-- 202612230002_clerk_exam_source_pages.sql
-- Store page-level PDF text extraction for audit/review. No OCR guesses.
create table if not exists public.clerk_exam_source_pages (
  id uuid primary key default gen_random_uuid(),
  source_id uuid not null references public.clerk_exam_sources(id) on delete cascade,
  page_number integer not null check (page_number > 0),
  extracted_text text not null default '',
  extraction_method text not null default 'pypdf',
  extraction_status text not null check (extraction_status in ('TEXT_EXTRACTED','IMAGE_ONLY','FAILED')),
  review_status text not null default 'NOT_REVIEWED'
    check (review_status in ('NOT_REVIEWED','VERIFIED','NEEDS_OCR','REJECTED')),
  page_sha256 text check (page_sha256 is null or page_sha256 ~ '^[0-9a-f]{64}$'),
  created_at timestamptz not null default now(),
  unique(source_id,page_number)
);
create index if not exists clerk_exam_source_pages_source_idx
  on public.clerk_exam_source_pages(source_id,page_number);
alter table public.clerk_exam_source_pages enable row level security;
drop policy if exists clerk_source_pages_read_verified on public.clerk_exam_source_pages;
create policy clerk_source_pages_read_verified on public.clerk_exam_source_pages
 for select to authenticated using (
   exists(select 1 from public.clerk_exam_sources s
     where s.id=clerk_exam_source_pages.source_id
       and s.verification_status in ('VERIFIED','CORRECTED'))
 );
revoke all on public.clerk_exam_source_pages from anon, authenticated;
grant select on public.clerk_exam_source_pages to authenticated;
grant all on public.clerk_exam_source_pages to service_role;
comment on table public.clerk_exam_source_pages is '逐頁 PDF 文字擷取結果；影像頁標示 IMAGE_ONLY，需 OCR/人工覆核，不自動編造成題目。';
