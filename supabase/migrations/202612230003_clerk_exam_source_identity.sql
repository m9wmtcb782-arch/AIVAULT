-- 202612230003_clerk_exam_source_identity.sql
-- One binary PDF may legitimately serve multiple exam-year/grade/subject records.
-- Keep one Storage object by SHA-256, but allow distinct source metadata rows.
drop index if exists public.clerk_exam_sources_hash_uq;
create unique index if not exists clerk_exam_sources_identity_uq
  on public.clerk_exam_sources(file_sha256, roc_year, grade, subject_name, document_type)
  where file_sha256 is not null;
