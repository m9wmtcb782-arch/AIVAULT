-- 天衡股市：修正 statement timeout（500）。PostgREST 把 metadata->>'key' 的 key 當參數（metadata->>$1），
-- 一般計畫（generic plan）會因此用不到運算式索引而全表掃描（31 萬列）。改由下列 RPC（key 為字面值，索引可用；SECURITY INVOKER，RLS 照常套用）。
create or replace function public.th_ds(p_ds text, p_key text default null, p_val text default null)
returns setof public.tax_audit_datasets language plpgsql stable security invoker set search_path = public as $f$
begin
  if p_key is null then
    return query execute 'select * from public.tax_audit_datasets where metadata->>''dataset_id'' = $1' using p_ds;
  elsif p_key in ('id','code','industry','ym','type') then
    return query execute format('select * from public.tax_audit_datasets where metadata->>''dataset_id'' = $1 and metadata->>%L = $2', p_key) using p_ds, p_val;
  else raise exception 'th_ds: key not allowed'; end if;
end $f$;
create or replace function public.th_ds_codes(p_ds text, p_codes text[], p_yms text[])
returns setof public.tax_audit_datasets language plpgsql stable security invoker set search_path = public as $f$
begin
  return query execute 'select * from public.tax_audit_datasets where metadata->>''dataset_id'' = $1 and metadata->>''code'' = any($2) and metadata->>''ym'' = any($3)' using p_ds, p_codes, p_yms;
end $f$;
create or replace function public.th_ds_prefix(p_prefix text)
returns setof public.tax_audit_datasets language plpgsql stable security invoker set search_path = public as $f$
begin
  if p_prefix !~ '^[A-Za-z0-9-]+$' then raise exception 'th_ds_prefix: bad prefix'; end if;
  return query execute format('select * from public.tax_audit_datasets where metadata->>''dataset_id'' like %L', p_prefix || '%');
end $f$;
revoke all on function public.th_ds(text,text,text), public.th_ds_codes(text,text[],text[]), public.th_ds_prefix(text) from public, anon;
grant execute on function public.th_ds(text,text,text), public.th_ds_codes(text,text[],text[]), public.th_ds_prefix(text) to authenticated;
create index if not exists tax_audit_datasets_dsid_prefix_idx on public.tax_audit_datasets ((metadata->>'dataset_id') text_pattern_ops);
