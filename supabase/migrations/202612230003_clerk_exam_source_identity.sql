-- 20261223_clerk_exam_source_identity.sql
-- One binary PDF may legitimately serve multiple exam-year/grade/subject records.
-- Preserve category, session and exam name as part of provenance identity as well.
-- Storage still stores each unique binary once by SHA-256.
drop index if exists public.clerk_exam_sources_hash_uq;
create unique index if not exists clerk_exam_sources_identity_uq
  on public.clerk_exam_sources(
    file_sha256,
    roc_year,
    grade,
    subject_name,
    document_type,
    coalesce(exam_type, ''),
    coalesce(metadata->>'category', ''),
    coalesce(metadata->>'session', '')
  )
  where file_sha256 is not null;
