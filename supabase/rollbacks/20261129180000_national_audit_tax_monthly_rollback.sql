-- 回滾 20261129180000_national_audit_tax_monthly.sql（只移除該檔新增的物件）
drop policy if exists national_audit_tax_monthly_read on public.national_audit_tax_monthly;
drop table if exists public.national_audit_tax_monthly;
