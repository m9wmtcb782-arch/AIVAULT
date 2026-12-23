-- Rollback for 202612230003_clerk_exam_source_identity.sql
-- This rollback can fail safely if distinct source metadata rows now share a file hash.
-- Before rollback, inspect duplicate hashes and consolidate rows without losing provenance.
drop index if exists public.clerk_exam_sources_identity_uq;
create unique index if not exists clerk_exam_sources_hash_uq
  on public.clerk_exam_sources(file_sha256) where file_sha256 is not null;
