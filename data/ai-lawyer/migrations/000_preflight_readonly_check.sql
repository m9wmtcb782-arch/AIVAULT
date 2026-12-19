-- AIVAULT AI LAWYER — Bot 02（Wave 8）
-- 000_preflight_readonly_check.sql：套用 001–004 之前（與之後）的唯讀健康檢查
-- 本檔只有 SELECT 陳述式：沒有 DDL、DML、SET 或任何寫入。可在套用前與套用後重複執行。
-- 每一段以 check_name 標示檢查項目。

-- [1] 資料庫總大小、MB、距離 5 GB 門檻與 4.5 GB 停止線的餘裕
select
  'db_size' as check_name,
  current_database() as database_name,
  pg_database_size(current_database()) as size_bytes,
  round(pg_database_size(current_database()) / 1048576.0, 2) as size_mb,
  5368709120::bigint as threshold_5gb_bytes,
  round((5368709120::bigint - pg_database_size(current_database())) / 1048576.0, 2) as headroom_to_5gb_mb,
  round((4831838208::bigint - pg_database_size(current_database())) / 1048576.0, 2) as headroom_to_4_5gb_mb,
  case
    when pg_database_size(current_database()) >= 5368709120::bigint then 'STOP_5GB_REACHED'
    when pg_database_size(current_database()) >= 4831838208::bigint then 'STOP_4_5GB_REACHED'
    else 'OK'
  end as capacity_status;

-- [2] 連線數與 max_connections、快取命中率
select
  'connections_and_cache' as check_name,
  (select count(*) from pg_stat_activity) as total_connections,
  (select count(*) from pg_stat_activity where state = 'active') as active_connections,
  current_setting('max_connections')::int as max_connections,
  round(100.0 * (select count(*) from pg_stat_activity) / current_setting('max_connections')::int, 2) as connection_usage_pct,
  (select blks_hit from pg_stat_database where datname = current_database()) as blks_hit,
  (select blks_read from pg_stat_database where datname = current_database()) as blks_read,
  (select round(100.0 * blks_hit / nullif(blks_hit + blks_read, 0), 2) from pg_stat_database where datname = current_database()) as cache_hit_pct;

-- [3] 既有 dark_star_legal_* 資料表的筆數與 RLS 狀態（資料表不存在時筆數為 null）
select
  'dark_star_legal_tables' as check_name,
  t.table_name,
  to_regclass('public.' || t.table_name) is not null as table_exists,
  c.relrowsecurity as rls_enabled,
  c.relforcerowsecurity as rls_forced,
  case when to_regclass('public.' || t.table_name) is not null
    then (xpath('/row/n/text()', query_to_xml(format('select count(*) as n from public.%I', t.table_name), false, true, '')))[1]::text::bigint
  end as row_count
from (values
  ('dark_star_legal_sources'),
  ('dark_star_legal_sections'),
  ('dark_star_legal_citations'),
  ('dark_star_legal_ingestion_runs')
) as t(table_name)
left join pg_class c on c.oid = to_regclass('public.' || t.table_name)
order by t.table_name;

-- [4] 衝突檢查：套用 001 之前，ai_lawyer_* 資料表、view、函式應為 0
select
  'ai_lawyer_conflicts' as check_name,
  (select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace
     where n.nspname = 'public' and c.relkind in ('r', 'p') and c.relname like 'ai\_lawyer\_%') as ai_lawyer_tables,
  (select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace
     where n.nspname = 'public' and c.relkind in ('v', 'm') and c.relname like 'ai\_lawyer\_%') as ai_lawyer_views,
  (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public' and p.proname like 'ai\_lawyer\_%') as ai_lawyer_functions,
  (select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace
     where n.nspname = 'public' and c.relkind = 'r' and c.relname like 'ai\_lawyer\_%' and not c.relrowsecurity) as ai_lawyer_tables_without_rls,
  case when
    (select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace
       where n.nspname = 'public' and c.relname like 'ai\_lawyer\_%') = 0
    and (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
       where n.nspname = 'public' and p.proname like 'ai\_lawyer\_%') = 0
  then 'CLEAN_BEFORE_001' else 'AI_LAWYER_OBJECTS_PRESENT' end as conflict_status;

-- [4b] 套用後檢查：ai_lawyer_* 資料表清單與 RLS（套用 001–004 後預期 21 張且全部啟用 RLS）
select
  'ai_lawyer_tables_detail' as check_name,
  c.relname as table_name,
  c.relrowsecurity as rls_enabled
from pg_class c join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public' and c.relkind in ('r', 'p') and c.relname like 'ai\_lawyer\_%'
order by c.relname;

-- [5] 已安裝的擴充功能
select
  'extensions' as check_name,
  e.extname,
  e.extversion,
  n.nspname as schema_name
from pg_extension e join pg_namespace n on n.oid = e.extnamespace
order by e.extname;

-- [5b] 目標擴充功能是否已安裝（只查詢，不安裝）
select
  'target_extensions' as check_name,
  x.extname,
  exists (select 1 from pg_extension e where e.extname = x.extname) as installed,
  (select extversion from pg_extension e where e.extname = x.extname) as installed_version,
  exists (select 1 from pg_available_extensions a where a.name = x.extname) as available
from (values ('pgcrypto'), ('vector'), ('pg_trgm'), ('unaccent')) as x(extname)
order by x.extname;
