-- 還原 top100／500 修正：刪除 RPC、前綴索引與 TWSE-TOP100-MARKETCAP 資料列
drop function if exists public.th_ds(text,text,text);
drop function if exists public.th_ds_codes(text,text[],text[]);
drop function if exists public.th_ds_prefix(text);
drop index if exists public.tax_audit_datasets_dsid_prefix_idx;
delete from public.tax_audit_datasets where metadata->>'dataset_id' = 'TWSE-TOP100-MARKETCAP';
