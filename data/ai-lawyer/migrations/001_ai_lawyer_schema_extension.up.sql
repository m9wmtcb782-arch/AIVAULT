-- =====================================================================
-- AIVAULT AI LAWYER — Bot 02（後端資料工程）
-- 001_ai_lawyer_schema_extension.up.sql
-- 第二階段資料表擴充「草稿」：截至提交時【尚未】套用到 Supabase clcddygkaaqqtsbswgdf。
-- 狀態：REQUIRES TEST（已用 libpg_query 做語法解析；尚未在任何 Postgres 實例實際執行）。
--
-- 設計原則
--   1. 只新增（ADD-only）。不 DROP、不 ALTER 任何既有資料表，特別是
--      dark_star_legal_sources / dark_star_legal_sections /
--      dark_star_legal_citations / dark_star_legal_ingestion_runs /
--      dark_star_legal_uploads / legal_cases / legal_citations。
--   2. 新表以 nullable FK 參照既有 dark_star_legal_*（ON DELETE SET NULL），
--      不會對既有資料表加上 trigger 或欄位。
--   3. 每張新 public 表都啟用 RLS；公開官方資料只開放 SELECT 給 anon / authenticated；
--      匯入批次、失敗紀錄、新聞全文只給 service_role（繞過 RLS）使用，不建立前端 policy。
--   4. 不使用 SECURITY DEFINER；view 一律 WITH (security_invoker = true)。
--   5. 不新增 extension：pg_trgm 目前【未安裝】於第一基地，因此中文子字串檢索先用
--      正規化文字 + 應用層過濾；若日後核准安裝 pg_trgm，再另寫 002 migration。
--   6. 全文檢索沿用既有作法：generated tsvector（'simple' 設定）+ GIN。
--      注意：'simple' 對中文不做斷詞，關鍵詞檢索需搭配 ILIKE / 條號 / 案號索引。
--   7. SHA-256 去重：版本、條文版本、裁判、函釋、新聞皆有 sha256 欄位與唯一索引。
--   8. 回復方式：執行 001_ai_lawyer_schema_extension.down.sql。
-- =====================================================================

begin;

-- ---------------------------------------------------------------------
-- 0. 法域代碼（A：保留全球法域欄位）
-- ---------------------------------------------------------------------
create table if not exists public.ai_lawyer_jurisdictions (
  jurisdiction_code text primary key,
  country_code      text not null,
  name_zh           text not null,
  name_en           text,
  default_language_code text not null default 'zh-Hant',
  created_at        timestamptz not null default now(),
  constraint ai_lawyer_jurisdictions_code_chk check (jurisdiction_code ~ '^[A-Z]{2}(-[A-Z0-9]{1,8})?$'),
  constraint ai_lawyer_jurisdictions_country_chk check (country_code ~ '^[A-Z]{2}$')
);
comment on table public.ai_lawyer_jurisdictions is 'AI LAWYER 法域代碼表（ISO 3166-1 alpha-2 國碼 + 可選子區域）';

insert into public.ai_lawyer_jurisdictions (jurisdiction_code, country_code, name_zh, name_en, default_language_code)
values
  ('TW', 'TW', '中華民國（臺灣）', 'Taiwan', 'zh-Hant'),
  ('CN', 'CN', '中華人民共和國（中國大陸）', 'China', 'zh-Hans'),
  ('HK', 'HK', '香港', 'Hong Kong', 'zh-Hant'),
  ('MO', 'MO', '澳門', 'Macao', 'zh-Hant'),
  ('JP', 'JP', '日本', 'Japan', 'ja'),
  ('KR', 'KR', '韓國', 'Korea', 'ko'),
  ('US', 'US', '美國', 'United States', 'en'),
  ('DE', 'DE', '德國', 'Germany', 'de'),
  ('GB', 'GB', '英國', 'United Kingdom', 'en'),
  ('EU', 'EU', '歐洲聯盟', 'European Union', 'en')
on conflict (jurisdiction_code) do nothing;

-- ---------------------------------------------------------------------
-- 1. 資料來源登錄（D、E：來源、授權、原文連結、來源追蹤）
-- ---------------------------------------------------------------------
create table if not exists public.ai_lawyer_data_sources (
  id                 uuid primary key default gen_random_uuid(),
  source_key         text not null,
  jurisdiction_code  text not null references public.ai_lawyer_jurisdictions (jurisdiction_code),
  provider           text not null,
  dataset_name       text not null,
  base_url           text not null,
  access_method      text not null,
  license_name       text,
  license_url        text,
  terms_note         text,
  requires_account   boolean not null default false,
  update_frequency   text,
  is_enabled         boolean not null default false,
  last_checked_at    timestamptz,
  last_source_sha256 text,
  metadata           jsonb not null default '{}'::jsonb,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  constraint ai_lawyer_data_sources_key_uq unique (source_key),
  constraint ai_lawyer_data_sources_access_chk check (access_method in ('open_data_file', 'open_api', 'account_api', 'manual_upload', 'rss', 'web_page')),
  constraint ai_lawyer_data_sources_sha_chk check (last_source_sha256 is null or last_source_sha256 ~ '^[0-9a-f]{64}$')
);
create index if not exists ai_lawyer_data_sources_jur_idx on public.ai_lawyer_data_sources (jurisdiction_code);
comment on table public.ai_lawyer_data_sources is 'AI LAWYER 公開資料來源登錄（含授權條款與是否需帳號）；is_enabled 預設 false';

insert into public.ai_lawyer_data_sources
  (source_key, jurisdiction_code, provider, dataset_name, base_url, access_method, license_name, license_url, terms_note, requires_account, update_frequency)
values
  ('TW_MOJ_LAW_OPENAPI_CH_LAW', 'TW', '法務部全國法規資料庫', '中文法規_法律資料檔（OpenAPI /Ch/Law/JSON）', 'https://law.moj.gov.tw/api/Ch/Law/JSON', 'open_api', '政府資料開放授權條款-第1版', 'https://data.gov.tw/license', 'data.gov.tw dataset 18289 標示免費、每月更新；僅含現行版本與沿革文字，不含歷史條文全文', false, 'monthly'),
  ('TW_MOJ_LAW_OPENAPI_CH_ORDER', 'TW', '法務部全國法規資料庫', '中文法規_命令資料檔（OpenAPI /Ch/Order/JSON）', 'https://law.moj.gov.tw/api/Ch/Order/JSON', 'open_api', '政府資料開放授權條款-第1版', 'https://data.gov.tw/license', 'data.gov.tw dataset 18290 標示免費、每月更新', false, 'monthly'),
  ('TW_MOJ_LAW_HISTORY_PAGE', 'TW', '法務部全國法規資料庫', '法規沿革與歷史法規頁（LawHistory / OldVer）', 'https://law.moj.gov.tw/LawClass/LawHistory.aspx', 'web_page', null, null, '歷史版本全文需逐頁取得；使用條款與頻率限制 NOT VERIFIED，須低頻率、保留來源', false, null),
  ('TW_JUDICIAL_JUDGMENT_API', 'TW', '司法院', '司法院裁判書開放 API（Auth / JList / JDoc）', 'https://data.judicial.gov.tw/jdg/api/', 'account_api', '政府資料開放授權條款-第1版', 'https://data.gov.tw/license', '需於司法院資料開放平臺申請帳號；僅每日 00:00-06:00 提供服務；已移除或不公開之裁判須同步刪除；須符合個人資料保護規定', true, 'daily'),
  ('TW_CONS_COURT', 'TW', '司法院憲法法庭', '憲法法庭判決、大法官解釋', 'https://cons.judicial.gov.tw/', 'web_page', null, null, '開放資料或批次下載方式 NOT VERIFIED', false, null),
  ('TW_MOF_INTERPRETATION', 'TW', '財政部', '財政部各稅法令函釋檢索系統', 'https://ttc.mof.gov.tw/', 'web_page', null, null, '批次下載或授權方式 NOT VERIFIED', false, null),
  ('TW_MOL_LAWS', 'TW', '勞動部', '勞動法令查詢系統', 'https://laws.mol.gov.tw/', 'web_page', null, null, '批次下載或授權方式 NOT VERIFIED', false, null),
  ('TW_MOEA_LAWS', 'TW', '經濟部', '經濟部主管法規查詢系統', 'https://law.moea.gov.tw/', 'web_page', null, null, '批次下載或授權方式 NOT VERIFIED', false, null)
on conflict (source_key) do nothing;

-- ---------------------------------------------------------------------
-- 2. 匯入批次與失敗紀錄（E）— 僅 service_role
-- ---------------------------------------------------------------------
create table if not exists public.ai_lawyer_import_batches (
  id                  uuid primary key default gen_random_uuid(),
  data_source_id      uuid not null references public.ai_lawyer_data_sources (id) on delete restrict,
  legacy_run_id       uuid references public.dark_star_legal_ingestion_runs (id) on delete set null,
  batch_kind          text not null,
  status              text not null default 'queued',
  source_file_name    text,
  source_sha256       text,
  source_update_label text,
  cursor_state        jsonb not null default '{}'::jsonb,
  items_total         integer not null default 0,
  items_inserted      integer not null default 0,
  items_updated       integer not null default 0,
  items_skipped_dup   integer not null default 0,
  items_failed        integer not null default 0,
  bytes_estimated     bigint,
  error_message       text,
  started_at          timestamptz,
  completed_at        timestamptz,
  created_at          timestamptz not null default now(),
  constraint ai_lawyer_import_batches_kind_chk check (batch_kind in ('statute_current', 'statute_history', 'judgment', 'interpretation', 'news', 'reconcile_removed')),
  constraint ai_lawyer_import_batches_status_chk check (status in ('queued', 'processing', 'completed', 'partial', 'failed', 'cancelled')),
  constraint ai_lawyer_import_batches_sha_chk check (source_sha256 is null or source_sha256 ~ '^[0-9a-f]{64}$')
);
create index if not exists ai_lawyer_import_batches_source_idx on public.ai_lawyer_import_batches (data_source_id, created_at desc);
create index if not exists ai_lawyer_import_batches_legacy_run_idx on public.ai_lawyer_import_batches (legacy_run_id) where legacy_run_id is not null;
create index if not exists ai_lawyer_import_batches_status_idx on public.ai_lawyer_import_batches (status) where status in ('queued', 'processing', 'failed', 'partial');
create unique index if not exists ai_lawyer_import_batches_done_sha_uidx on public.ai_lawyer_import_batches (data_source_id, batch_kind, source_sha256) where status = 'completed' and source_sha256 is not null;
comment on table public.ai_lawyer_import_batches is 'AI LAWYER 分批匯入紀錄；legacy_run_id 可選擇性對應既有 dark_star_legal_ingestion_runs';

create table if not exists public.ai_lawyer_import_failures (
  id             uuid primary key default gen_random_uuid(),
  batch_id       uuid not null references public.ai_lawyer_import_batches (id) on delete cascade,
  item_key       text,
  stage          text not null,
  error_code     text,
  error_message  text,
  payload_sha256 text,
  retry_count    integer not null default 0,
  resolved_at    timestamptz,
  created_at     timestamptz not null default now(),
  constraint ai_lawyer_import_failures_sha_chk check (payload_sha256 is null or payload_sha256 ~ '^[0-9a-f]{64}$')
);
create index if not exists ai_lawyer_import_failures_batch_idx on public.ai_lawyer_import_failures (batch_id);
create index if not exists ai_lawyer_import_failures_open_idx on public.ai_lawyer_import_failures (created_at) where resolved_at is null;

-- ---------------------------------------------------------------------
-- 3. 法規（A）
-- ---------------------------------------------------------------------
create table if not exists public.ai_lawyer_statutes (
  id                 uuid primary key default gen_random_uuid(),
  jurisdiction_code  text not null default 'TW' references public.ai_lawyer_jurisdictions (jurisdiction_code),
  language_code      text not null default 'zh-Hant',
  statute_code       text not null,
  title              text not null,
  title_en           text,
  short_title        text,
  law_level          text,
  category_path      text,
  field_tags         text[] not null default '{}'::text[],
  status             text not null default 'current',
  official_url       text,
  promulgated_date   date,
  latest_amended_date date,
  data_source_id     uuid references public.ai_lawyer_data_sources (id) on delete set null,
  legacy_source_id   uuid references public.dark_star_legal_sources (id) on delete set null,
  metadata           jsonb not null default '{}'::jsonb,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  constraint ai_lawyer_statutes_code_uq unique (jurisdiction_code, language_code, statute_code),
  constraint ai_lawyer_statutes_status_chk check (status in ('current', 'abolished', 'ceased', 'unknown')),
  constraint ai_lawyer_statutes_level_chk check (law_level is null or law_level in ('constitution', 'law', 'order', 'treaty', 'other'))
);
create index if not exists ai_lawyer_statutes_title_idx on public.ai_lawyer_statutes (jurisdiction_code, title);
create index if not exists ai_lawyer_statutes_data_source_idx on public.ai_lawyer_statutes (data_source_id) where data_source_id is not null;
create index if not exists ai_lawyer_statutes_legacy_idx on public.ai_lawyer_statutes (legacy_source_id) where legacy_source_id is not null;
create index if not exists ai_lawyer_statutes_fields_idx on public.ai_lawyer_statutes using gin (field_tags);
comment on table public.ai_lawyer_statutes is 'AI LAWYER 法規主檔；statute_code 於臺灣為全國法規資料庫 pcode（由 LawURL 取得）';
comment on column public.ai_lawyer_statutes.field_tags is '領域標籤，例如 constitution / civil / criminal / administrative / civil_procedure / criminal_procedure / administrative_litigation / corporate / commercial / labor / tax / ip';

-- ---------------------------------------------------------------------
-- 4. 法規版本（C：修正/公布/生效日、歷史版本）
-- ---------------------------------------------------------------------
create table if not exists public.ai_lawyer_statute_versions (
  id                 uuid primary key default gen_random_uuid(),
  statute_id         uuid not null references public.ai_lawyer_statutes (id) on delete cascade,
  version_label      text,
  version_kind       text not null default 'current',
  amended_date       date,
  promulgated_date   date,
  effective_date     date,
  effective_basis    text not null default 'unknown',
  valid_from         date,
  valid_to           date,
  is_current         boolean not null default false,
  foreword           text,
  histories_text     text,
  official_url       text,
  content_sha256     text not null,
  source_fetched_at  timestamptz,
  import_batch_id    uuid references public.ai_lawyer_import_batches (id) on delete set null,
  metadata           jsonb not null default '{}'::jsonb,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  constraint ai_lawyer_statute_versions_sha_uq unique (statute_id, content_sha256),
  constraint ai_lawyer_statute_versions_kind_chk check (version_kind in ('current', 'historical', 'abolished')),
  constraint ai_lawyer_statute_versions_basis_chk check (effective_basis in ('official_explicit', 'history_text', 'default_rule', 'unknown')),
  constraint ai_lawyer_statute_versions_sha_chk check (content_sha256 ~ '^[0-9a-f]{64}$'),
  constraint ai_lawyer_statute_versions_range_chk check (valid_to is null or valid_from is null or valid_to >= valid_from)
);
create unique index if not exists ai_lawyer_statute_versions_current_uidx on public.ai_lawyer_statute_versions (statute_id) where is_current;
create index if not exists ai_lawyer_statute_versions_pit_idx on public.ai_lawyer_statute_versions (statute_id, valid_from, valid_to);
create index if not exists ai_lawyer_statute_versions_batch_idx on public.ai_lawyer_statute_versions (import_batch_id) where import_batch_id is not null;
comment on table public.ai_lawyer_statute_versions is 'AI LAWYER 法規版本；valid_from/valid_to 供案件發生時適用版本（point-in-time）查詢；effective_basis 標示生效日來源，unknown 時不得假裝已確認';

-- ---------------------------------------------------------------------
-- 5. 條文（A、E：條文索引、全文搜尋）
-- ---------------------------------------------------------------------
create table if not exists public.ai_lawyer_statute_articles (
  id                 uuid primary key default gen_random_uuid(),
  version_id         uuid not null references public.ai_lawyer_statute_versions (id) on delete cascade,
  statute_id         uuid not null references public.ai_lawyer_statutes (id) on delete cascade,
  ordinal            integer not null,
  entry_type         text not null default 'article',
  article_no_raw     text,
  article_key        text,
  chapter_path       text,
  content            text not null,
  normalized_content text,
  content_sha256     text not null,
  legacy_section_id  uuid references public.dark_star_legal_sections (id) on delete set null,
  search_vector      tsvector generated always as (to_tsvector('simple'::regconfig, coalesce(article_no_raw, ''::text) || ' '::text || coalesce(content, ''::text))) stored,
  metadata           jsonb not null default '{}'::jsonb,
  created_at         timestamptz not null default now(),
  constraint ai_lawyer_statute_articles_ord_uq unique (version_id, ordinal),
  constraint ai_lawyer_statute_articles_type_chk check (entry_type in ('article', 'chapter', 'preamble', 'appendix')),
  constraint ai_lawyer_statute_articles_sha_chk check (content_sha256 ~ '^[0-9a-f]{64}$')
);
create index if not exists ai_lawyer_statute_articles_key_idx on public.ai_lawyer_statute_articles (statute_id, article_key);
create index if not exists ai_lawyer_statute_articles_statute_idx on public.ai_lawyer_statute_articles (statute_id);
create index if not exists ai_lawyer_statute_articles_legacy_idx on public.ai_lawyer_statute_articles (legacy_section_id) where legacy_section_id is not null;
create index if not exists ai_lawyer_statute_articles_search_idx on public.ai_lawyer_statute_articles using gin (search_vector);
create index if not exists ai_lawyer_statute_articles_sha_idx on public.ai_lawyer_statute_articles (content_sha256);
comment on column public.ai_lawyer_statute_articles.article_key is '正規化條號：第 15-1 條 → 15-1；第 15 條 → 15';

-- ---------------------------------------------------------------------
-- 6. 新舊法差異（C）
-- ---------------------------------------------------------------------
create table if not exists public.ai_lawyer_statute_diffs (
  id               uuid primary key default gen_random_uuid(),
  statute_id       uuid not null references public.ai_lawyer_statutes (id) on delete cascade,
  from_version_id  uuid not null references public.ai_lawyer_statute_versions (id) on delete cascade,
  to_version_id    uuid not null references public.ai_lawyer_statute_versions (id) on delete cascade,
  article_key      text not null,
  change_type      text not null,
  old_text         text,
  new_text         text,
  diff_method      text not null default 'exact_sha256',
  created_at       timestamptz not null default now(),
  constraint ai_lawyer_statute_diffs_uq unique (from_version_id, to_version_id, article_key),
  constraint ai_lawyer_statute_diffs_change_chk check (change_type in ('added', 'deleted', 'amended', 'renumbered', 'unchanged')),
  constraint ai_lawyer_statute_diffs_versions_chk check (from_version_id <> to_version_id)
);
create index if not exists ai_lawyer_statute_diffs_statute_idx on public.ai_lawyer_statute_diffs (statute_id, article_key);
create index if not exists ai_lawyer_statute_diffs_to_idx on public.ai_lawyer_statute_diffs (to_version_id);

-- ---------------------------------------------------------------------
-- 7. 司法資料：裁判（B）
-- ---------------------------------------------------------------------
create table if not exists public.ai_lawyer_judgments (
  id                  uuid primary key default gen_random_uuid(),
  jurisdiction_code   text not null default 'TW' references public.ai_lawyer_jurisdictions (jurisdiction_code),
  language_code       text not null default 'zh-Hant',
  judgment_uid        text not null,
  court_code          text,
  court_name          text,
  court_level         text not null default 'unknown',
  case_category       text,
  case_year           integer,
  case_code           text,
  case_number         text,
  decision_date       date,
  cause               text,
  full_text           text,
  full_text_format    text not null default 'text',
  full_text_file_url  text,
  summary             text,
  content_sha256      text not null,
  official_url        text,
  is_removed          boolean not null default false,
  removed_at          timestamptz,
  data_source_id      uuid references public.ai_lawyer_data_sources (id) on delete set null,
  import_batch_id     uuid references public.ai_lawyer_import_batches (id) on delete set null,
  legacy_legal_case_id uuid references public.legal_cases (id) on delete set null,
  search_vector       tsvector generated always as (to_tsvector('simple'::regconfig, coalesce(cause, ''::text) || ' '::text || coalesce(summary, ''::text))) stored,
  metadata            jsonb not null default '{}'::jsonb,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),
  constraint ai_lawyer_judgments_uid_uq unique (jurisdiction_code, judgment_uid),
  constraint ai_lawyer_judgments_level_chk check (court_level in ('supreme', 'supreme_administrative', 'high', 'high_administrative', 'district', 'constitutional', 'grand_chamber', 'disciplinary', 'other', 'unknown')),
  constraint ai_lawyer_judgments_cat_chk check (case_category is null or case_category in ('civil', 'criminal', 'administrative', 'disciplinary', 'constitutional', 'other')),
  constraint ai_lawyer_judgments_fmt_chk check (full_text_format in ('text', 'file', 'none')),
  constraint ai_lawyer_judgments_sha_chk check (content_sha256 ~ '^[0-9a-f]{64}$')
);
create index if not exists ai_lawyer_judgments_case_idx on public.ai_lawyer_judgments (court_code, case_year, case_code, case_number);
create index if not exists ai_lawyer_judgments_level_date_idx on public.ai_lawyer_judgments (court_level, decision_date desc) where not is_removed;
create index if not exists ai_lawyer_judgments_date_idx on public.ai_lawyer_judgments (decision_date desc);
create index if not exists ai_lawyer_judgments_sha_idx on public.ai_lawyer_judgments (content_sha256);
create index if not exists ai_lawyer_judgments_search_idx on public.ai_lawyer_judgments using gin (search_vector);
create index if not exists ai_lawyer_judgments_dsrc_idx on public.ai_lawyer_judgments (data_source_id) where data_source_id is not null;
create index if not exists ai_lawyer_judgments_batch_idx on public.ai_lawyer_judgments (import_batch_id) where import_batch_id is not null;
create index if not exists ai_lawyer_judgments_legacy_idx on public.ai_lawyer_judgments (legacy_legal_case_id) where legacy_legal_case_id is not null;
comment on table public.ai_lawyer_judgments is 'AI LAWYER 裁判；judgment_uid 為司法院 jid；is_removed=true 表示官方已移除或不公開，full_text 必須清空';

-- ---------------------------------------------------------------------
-- 8. 解釋、憲法判決、大法庭、行政函釋（B）
-- ---------------------------------------------------------------------
create table if not exists public.ai_lawyer_interpretations (
  id                 uuid primary key default gen_random_uuid(),
  jurisdiction_code  text not null default 'TW' references public.ai_lawyer_jurisdictions (jurisdiction_code),
  language_code      text not null default 'zh-Hant',
  doc_kind           text not null,
  doc_number         text not null,
  issuing_body       text,
  title              text,
  issue_date         date,
  issue_text         text,
  reasoning_text     text,
  full_text          text,
  content_sha256     text not null,
  official_url       text,
  data_source_id     uuid references public.ai_lawyer_data_sources (id) on delete set null,
  import_batch_id    uuid references public.ai_lawyer_import_batches (id) on delete set null,
  legacy_section_id  uuid references public.dark_star_legal_sections (id) on delete set null,
  search_vector      tsvector generated always as (to_tsvector('simple'::regconfig, coalesce(title, ''::text) || ' '::text || coalesce(issue_text, ''::text))) stored,
  metadata           jsonb not null default '{}'::jsonb,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  constraint ai_lawyer_interpretations_uq unique (jurisdiction_code, doc_kind, doc_number),
  constraint ai_lawyer_interpretations_kind_chk check (doc_kind in ('judicial_interpretation', 'constitutional_judgment', 'grand_chamber_ruling', 'administrative_interpretation', 'agency_directive', 'other')),
  constraint ai_lawyer_interpretations_sha_chk check (content_sha256 ~ '^[0-9a-f]{64}$')
);
create index if not exists ai_lawyer_interpretations_date_idx on public.ai_lawyer_interpretations (doc_kind, issue_date desc);
create index if not exists ai_lawyer_interpretations_search_idx on public.ai_lawyer_interpretations using gin (search_vector);
create index if not exists ai_lawyer_interpretations_dsrc_idx on public.ai_lawyer_interpretations (data_source_id) where data_source_id is not null;
create index if not exists ai_lawyer_interpretations_batch_idx on public.ai_lawyer_interpretations (import_batch_id) where import_batch_id is not null;
create index if not exists ai_lawyer_interpretations_legacy_idx on public.ai_lawyer_interpretations (legacy_section_id) where legacy_section_id is not null;

-- ---------------------------------------------------------------------
-- 9. 引用關係（B、E：裁判 ↔ 條文 ↔ 解釋）
-- ---------------------------------------------------------------------
create table if not exists public.ai_lawyer_citations (
  id                  uuid primary key default gen_random_uuid(),
  from_kind           text not null,
  from_judgment_id    uuid references public.ai_lawyer_judgments (id) on delete cascade,
  from_interpretation_id uuid references public.ai_lawyer_interpretations (id) on delete cascade,
  from_article_id     uuid references public.ai_lawyer_statute_articles (id) on delete cascade,
  to_statute_id       uuid references public.ai_lawyer_statutes (id) on delete set null,
  to_article_key      text,
  to_judgment_id      uuid references public.ai_lawyer_judgments (id) on delete set null,
  to_interpretation_id uuid references public.ai_lawyer_interpretations (id) on delete set null,
  target_reference    text,
  relation_type       text not null default 'cites',
  legacy_citation_id  uuid references public.dark_star_legal_citations (id) on delete set null,
  created_at          timestamptz not null default now(),
  constraint ai_lawyer_citations_from_chk check (
    (from_kind = 'judgment' and from_judgment_id is not null and from_interpretation_id is null and from_article_id is null) or
    (from_kind = 'interpretation' and from_interpretation_id is not null and from_judgment_id is null and from_article_id is null) or
    (from_kind = 'article' and from_article_id is not null and from_judgment_id is null and from_interpretation_id is null)
  ),
  constraint ai_lawyer_citations_rel_chk check (relation_type in ('cites', 'applies', 'interprets', 'follows', 'distinguishes', 'overrules', 'amends', 'mentions'))
);
create index if not exists ai_lawyer_citations_from_j_idx on public.ai_lawyer_citations (from_judgment_id) where from_judgment_id is not null;
create index if not exists ai_lawyer_citations_from_i_idx on public.ai_lawyer_citations (from_interpretation_id) where from_interpretation_id is not null;
create index if not exists ai_lawyer_citations_from_a_idx on public.ai_lawyer_citations (from_article_id) where from_article_id is not null;
create index if not exists ai_lawyer_citations_to_stat_idx on public.ai_lawyer_citations (to_statute_id, to_article_key) where to_statute_id is not null;
create index if not exists ai_lawyer_citations_to_j_idx on public.ai_lawyer_citations (to_judgment_id) where to_judgment_id is not null;
create index if not exists ai_lawyer_citations_to_i_idx on public.ai_lawyer_citations (to_interpretation_id) where to_interpretation_id is not null;
create index if not exists ai_lawyer_citations_legacy_idx on public.ai_lawyer_citations (legacy_citation_id) where legacy_citation_id is not null;

-- ---------------------------------------------------------------------
-- 10. 新聞與公開輿論（D）— 預設只保存標題、摘要、連結、授權；全文需授權允許
-- ---------------------------------------------------------------------
create table if not exists public.ai_lawyer_news_items (
  id                 uuid primary key default gen_random_uuid(),
  jurisdiction_code  text not null default 'TW' references public.ai_lawyer_jurisdictions (jurisdiction_code),
  language_code      text not null default 'zh-Hant',
  data_source_id     uuid not null references public.ai_lawyer_data_sources (id) on delete restrict,
  source_name        text not null,
  source_url         text not null,
  canonical_url      text,
  title              text not null,
  summary            text,
  full_text          text,
  full_text_allowed  boolean not null default false,
  author             text,
  published_at       timestamptz,
  fetched_at         timestamptz not null default now(),
  license_name       text,
  license_url        text,
  content_sha256     text not null,
  topic_tags         text[] not null default '{}'::text[],
  related_statute_id uuid references public.ai_lawyer_statutes (id) on delete set null,
  import_batch_id    uuid references public.ai_lawyer_import_batches (id) on delete set null,
  search_vector      tsvector generated always as (to_tsvector('simple'::regconfig, coalesce(title, ''::text) || ' '::text || coalesce(summary, ''::text))) stored,
  metadata           jsonb not null default '{}'::jsonb,
  created_at         timestamptz not null default now(),
  constraint ai_lawyer_news_items_url_uq unique (source_url),
  constraint ai_lawyer_news_items_sha_chk check (content_sha256 ~ '^[0-9a-f]{64}$'),
  constraint ai_lawyer_news_items_fulltext_chk check (full_text is null or full_text_allowed)
);
create index if not exists ai_lawyer_news_items_pub_idx on public.ai_lawyer_news_items (published_at desc);
create index if not exists ai_lawyer_news_items_dsrc_idx on public.ai_lawyer_news_items (data_source_id);
create index if not exists ai_lawyer_news_items_sha_idx on public.ai_lawyer_news_items (content_sha256);
create index if not exists ai_lawyer_news_items_search_idx on public.ai_lawyer_news_items using gin (search_vector);
create index if not exists ai_lawyer_news_items_tags_idx on public.ai_lawyer_news_items using gin (topic_tags);
create index if not exists ai_lawyer_news_items_statute_idx on public.ai_lawyer_news_items (related_statute_id) where related_statute_id is not null;
create index if not exists ai_lawyer_news_items_batch_idx on public.ai_lawyer_news_items (import_batch_id) where import_batch_id is not null;

create table if not exists public.ai_lawyer_sentiment_snapshots (
  id                 uuid primary key default gen_random_uuid(),
  jurisdiction_code  text not null default 'TW' references public.ai_lawyer_jurisdictions (jurisdiction_code),
  topic_key          text not null,
  related_statute_id uuid references public.ai_lawyer_statutes (id) on delete set null,
  window_start       timestamptz not null,
  window_end         timestamptz not null,
  item_count         integer not null default 0,
  positive_count     integer not null default 0,
  neutral_count      integer not null default 0,
  negative_count     integer not null default 0,
  method             text not null,
  method_version     text,
  sample_news_ids    uuid[] not null default '{}'::uuid[],
  created_at         timestamptz not null default now(),
  constraint ai_lawyer_sentiment_uq unique (jurisdiction_code, topic_key, window_start, window_end, method),
  constraint ai_lawyer_sentiment_window_chk check (window_end > window_start)
);
create index if not exists ai_lawyer_sentiment_topic_idx on public.ai_lawyer_sentiment_snapshots (topic_key, window_end desc);
create index if not exists ai_lawyer_sentiment_statute_idx on public.ai_lawyer_sentiment_snapshots (related_statute_id) where related_statute_id is not null;
comment on table public.ai_lawyer_sentiment_snapshots is 'AI LAWYER 公開輿論統計快照；必須記錄 method，未實測前不得填入數字';

-- ---------------------------------------------------------------------
-- 11. 唯讀檢視（security_invoker）
-- ---------------------------------------------------------------------
create or replace view public.ai_lawyer_current_articles_v
with (security_invoker = true) as
select
  s.id as statute_id,
  s.jurisdiction_code,
  s.language_code,
  s.statute_code,
  s.title,
  s.law_level,
  s.category_path,
  s.status as statute_status,
  v.id as version_id,
  v.amended_date,
  v.effective_date,
  v.effective_basis,
  a.id as article_id,
  a.ordinal,
  a.article_no_raw,
  a.article_key,
  a.chapter_path,
  a.content,
  a.content_sha256,
  coalesce(v.official_url, s.official_url) as official_url
from public.ai_lawyer_statutes s
join public.ai_lawyer_statute_versions v on v.statute_id = s.id and v.is_current
join public.ai_lawyer_statute_articles a on a.version_id = v.id
where a.entry_type = 'article';

-- ---------------------------------------------------------------------
-- 12. Point-in-time 查詢函式（C）— SECURITY INVOKER（預設），固定 search_path
--     回傳指定日期當天有效的版本之條文；若該法規沒有任何版本涵蓋該日期則回傳 0 列，
--     由 API 層回報 NOT VERIFIED，不得改用現行版本冒充。
-- ---------------------------------------------------------------------
create or replace function public.ai_lawyer_statute_articles_at(
  p_statute_code text,
  p_as_of date,
  p_jurisdiction_code text default 'TW',
  p_article_key text default null
)
returns table (
  statute_id uuid,
  version_id uuid,
  version_label text,
  valid_from date,
  valid_to date,
  effective_basis text,
  article_id uuid,
  article_key text,
  article_no_raw text,
  content text,
  official_url text,
  content_sha256 text
)
language sql
stable
security invoker
set search_path = public, pg_temp
as $fn$
  select s.id, v.id, v.version_label, v.valid_from, v.valid_to, v.effective_basis,
         a.id, a.article_key, a.article_no_raw, a.content,
         coalesce(v.official_url, s.official_url), a.content_sha256
  from public.ai_lawyer_statutes s
  join public.ai_lawyer_statute_versions v on v.statute_id = s.id
  join public.ai_lawyer_statute_articles a on a.version_id = v.id
  where s.statute_code = p_statute_code
    and s.jurisdiction_code = p_jurisdiction_code
    and v.valid_from is not null
    and v.valid_from <= p_as_of
    and (v.valid_to is null or v.valid_to >= p_as_of)
    and a.entry_type = 'article'
    and (p_article_key is null or a.article_key = p_article_key)
  order by v.valid_from desc, a.ordinal
$fn$;

-- ---------------------------------------------------------------------
-- 13. RLS 與權限
-- ---------------------------------------------------------------------
alter table public.ai_lawyer_jurisdictions        enable row level security;
alter table public.ai_lawyer_data_sources         enable row level security;
alter table public.ai_lawyer_import_batches       enable row level security;
alter table public.ai_lawyer_import_failures      enable row level security;
alter table public.ai_lawyer_statutes             enable row level security;
alter table public.ai_lawyer_statute_versions     enable row level security;
alter table public.ai_lawyer_statute_articles     enable row level security;
alter table public.ai_lawyer_statute_diffs        enable row level security;
alter table public.ai_lawyer_judgments            enable row level security;
alter table public.ai_lawyer_interpretations      enable row level security;
alter table public.ai_lawyer_citations            enable row level security;
alter table public.ai_lawyer_news_items           enable row level security;
alter table public.ai_lawyer_sentiment_snapshots  enable row level security;

-- 公開官方資料：只讀
drop policy if exists ai_lawyer_jurisdictions_public_read on public.ai_lawyer_jurisdictions;
create policy ai_lawyer_jurisdictions_public_read on public.ai_lawyer_jurisdictions
  for select to anon, authenticated using (true);

drop policy if exists ai_lawyer_data_sources_public_read on public.ai_lawyer_data_sources;
create policy ai_lawyer_data_sources_public_read on public.ai_lawyer_data_sources
  for select to anon, authenticated using (true);

drop policy if exists ai_lawyer_statutes_public_read on public.ai_lawyer_statutes;
create policy ai_lawyer_statutes_public_read on public.ai_lawyer_statutes
  for select to anon, authenticated using (true);

drop policy if exists ai_lawyer_statute_versions_public_read on public.ai_lawyer_statute_versions;
create policy ai_lawyer_statute_versions_public_read on public.ai_lawyer_statute_versions
  for select to anon, authenticated using (true);

drop policy if exists ai_lawyer_statute_articles_public_read on public.ai_lawyer_statute_articles;
create policy ai_lawyer_statute_articles_public_read on public.ai_lawyer_statute_articles
  for select to anon, authenticated using (true);

drop policy if exists ai_lawyer_statute_diffs_public_read on public.ai_lawyer_statute_diffs;
create policy ai_lawyer_statute_diffs_public_read on public.ai_lawyer_statute_diffs
  for select to anon, authenticated using (true);

drop policy if exists ai_lawyer_judgments_public_read on public.ai_lawyer_judgments;
create policy ai_lawyer_judgments_public_read on public.ai_lawyer_judgments
  for select to anon, authenticated using (is_removed = false);

drop policy if exists ai_lawyer_interpretations_public_read on public.ai_lawyer_interpretations;
create policy ai_lawyer_interpretations_public_read on public.ai_lawyer_interpretations
  for select to anon, authenticated using (true);

drop policy if exists ai_lawyer_citations_public_read on public.ai_lawyer_citations;
create policy ai_lawyer_citations_public_read on public.ai_lawyer_citations
  for select to anon, authenticated using (true);

drop policy if exists ai_lawyer_news_public_read on public.ai_lawyer_news_items;
create policy ai_lawyer_news_public_read on public.ai_lawyer_news_items
  for select to anon, authenticated using (true);

drop policy if exists ai_lawyer_sentiment_public_read on public.ai_lawyer_sentiment_snapshots;
create policy ai_lawyer_sentiment_public_read on public.ai_lawyer_sentiment_snapshots
  for select to anon, authenticated using (true);

-- 匯入批次與失敗紀錄：不建立 anon / authenticated policy（僅 service_role 可存取）

revoke all on public.ai_lawyer_jurisdictions, public.ai_lawyer_data_sources,
  public.ai_lawyer_import_batches, public.ai_lawyer_import_failures,
  public.ai_lawyer_statutes, public.ai_lawyer_statute_versions, public.ai_lawyer_statute_articles,
  public.ai_lawyer_statute_diffs, public.ai_lawyer_judgments, public.ai_lawyer_interpretations,
  public.ai_lawyer_citations, public.ai_lawyer_news_items, public.ai_lawyer_sentiment_snapshots
  from anon, authenticated;

grant select on public.ai_lawyer_jurisdictions, public.ai_lawyer_data_sources,
  public.ai_lawyer_statutes, public.ai_lawyer_statute_versions, public.ai_lawyer_statute_articles,
  public.ai_lawyer_statute_diffs, public.ai_lawyer_judgments, public.ai_lawyer_interpretations,
  public.ai_lawyer_citations, public.ai_lawyer_news_items, public.ai_lawyer_sentiment_snapshots
  to anon, authenticated;

grant select on public.ai_lawyer_current_articles_v to anon, authenticated;

revoke all on function public.ai_lawyer_statute_articles_at(text, date, text, text) from public;
grant execute on function public.ai_lawyer_statute_articles_at(text, date, text, text) to anon, authenticated, service_role;

commit;
