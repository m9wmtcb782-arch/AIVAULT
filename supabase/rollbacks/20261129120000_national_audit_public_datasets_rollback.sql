-- 回滾 20261129120000_national_audit_public_datasets.sql（只刪除該檔新增的兩張表）
-- 提案檔，未執行。執行前請先備份資料。
drop table if exists public.national_audit_parsed_rows;
drop table if exists public.national_audit_public_datasets;
