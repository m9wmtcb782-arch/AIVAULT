-- 還原 2026-12-13 的 odap 明細與最終審定數額表入庫（Base 1，Supabase 專案 clcddygkaaqqtsbswgdf）。
-- national_audit_parsed_rows.dataset_id 對 national_audit_public_datasets 設 ON DELETE CASCADE，
-- 刪資料集即連帶刪除其明細列。不動 RLS、不動資料表結構、不動其他資料集。
-- 預期刪除：資料集 15 個（ODAP-13973-CENTRAL-FY110～114、ODAP-13979-LOCAL-FY110～114、NAO-FINAL-AMOUNT-110～114-D1），明細列 228,915 列（odap 228,830 + 最終審定數額表 85）。
begin;
select count(*) as datasets_before from public.national_audit_public_datasets where id like 'ODAP-%' or id like 'NAO-FINAL-AMOUNT-%';
delete from public.national_audit_public_datasets where id like 'ODAP-%' or id like 'NAO-FINAL-AMOUNT-%';
select count(*) as leftover_rows from public.national_audit_parsed_rows where dataset_id like 'ODAP-%' or dataset_id like 'NAO-FINAL-AMOUNT-%';
commit;
-- 還原後 national_audit_parsed_rows 應回到 11,901 列、national_audit_public_datasets 回到 33 個（入庫前數量，見 PR 說明）。
-- 重新入庫：python3 scripts/national-audit/fetch_odap.py --cache <原始回應目錄>（或直接使用已提交的 raw/odap/*.json.gz）
--   → parse_odap.py --sql-dir DIR；parse_final_amount.py --ocr --sql-dir DIR；依序執行 datasets.sql、rows_NNNN.sql。
