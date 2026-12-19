-- =====================================================================
-- AIVAULT AI LAWYER — Bot 02（Wave 3）
-- 002 搜尋索引草稿：截至提交時【尚未】套用到 Supabase clcddygkaaqqtsbswgdf。
--
-- 前置：先套用 001_ai_lawyer_schema_extension.up.sql。
-- 特性：
--   * 只新增 ai_lawyer_* 索引與一個 ai_lawyer_* 檢視，不修改 001 既有物件、不改任何資料。
--   * 全部使用 if not exists / create or replace，可重複執行（冪等）。
--   * 不依賴 pg_trgm（線上第一基地未安裝 pg_trgm）。關鍵字搜尋使用既有 GIN(search_vector)
--     或一般 btree；若日後安裝 pg_trgm，可另行評估 trigram 索引。
--   * 不變更 RLS、policy 或權限。
-- =====================================================================

-- 法規名稱：完全比對與前綴搜尋（title text_pattern_ops 支援 LIKE '民法%'）
create index if not exists ai_lawyer_statutes_title_pattern_idx
  on public.ai_lawyer_statutes (title text_pattern_ops);

create index if not exists ai_lawyer_statutes_jur_code_status_idx
  on public.ai_lawyer_statutes (jurisdiction_code, status, statute_code);

-- 條號：跨版本以正規化條號查詢（例如 article_key = '184' 或 '6-1'）
create index if not exists ai_lawyer_statute_articles_version_key_idx
  on public.ai_lawyer_statute_articles (version_id, article_key)
  where entry_type = 'article';

-- 版本：現行版本與半開區間 [effective_from, effective_to) 查詢
create index if not exists ai_lawyer_statute_versions_statute_current_idx
  on public.ai_lawyer_statute_versions (statute_id, is_current, effective_from, effective_to);

-- 標準 20 欄位紀錄：依來源與 citation 查詢，排除 RETRACTED / QUARANTINED
create index if not exists ai_lawyer_legal_records_search_idx
  on public.ai_lawyer_legal_records (source_id, citation_key, effective_from)
  where record_status not in ('RETRACTED', 'QUARANTINED');

create index if not exists ai_lawyer_legal_records_title_pattern_idx
  on public.ai_lawyer_legal_records (title text_pattern_ops)
  where record_status not in ('RETRACTED', 'QUARANTINED');

-- 裁判：字號與法院
create index if not exists ai_lawyer_judgments_cause_pattern_idx
  on public.ai_lawyer_judgments (cause text_pattern_ops)
  where not is_removed;

-- 搜尋用檢視：只列出可見（非 RETRACTED / QUARANTINED）且非衝突停止的標準紀錄
create or replace view public.ai_lawyer_searchable_records_v
with (security_invoker = true)
as
select r.record_id, r.source_id, r.jurisdiction, r.document_type, r.title, r.citation,
       r.source_url, r.published_at, r.retrieved_at, r.effective_from, r.effective_to,
       r.version_label, r.license_status, r.verification_status, r.content_sha256,
       r.ingestion_status, r.verified_at, r.verified_by, r.created_at, r.updated_at,
       r.layer, r.record_status
  from public.ai_lawyer_legal_records r
 where r.record_status not in ('RETRACTED', 'QUARANTINED')
   and r.ingestion_status <> 'HALTED_VERSION_CONFLICT';

comment on view public.ai_lawyer_searchable_records_v is
  'AI LAWYER 搜尋用標準 20 欄位紀錄；排除 RETRACTED / QUARANTINED 與 HALTED_VERSION_CONFLICT。security_invoker，沿用底層資料表 RLS。';
