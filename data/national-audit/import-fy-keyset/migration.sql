-- 天衡匯入 114 年卡住修正：fiscal_year+id 複合索引，讓「某年度、依 id 分頁」每頁只掃該年度列。
create index if not exists national_audit_parsed_rows_fy_id_idx on public.national_audit_parsed_rows (fiscal_year, id);
