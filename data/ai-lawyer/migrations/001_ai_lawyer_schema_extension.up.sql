-- =====================================================================
-- AIVAULT AI LAWYER — Bot 02（後端資料工程）
-- 001_ai_lawyer_schema_extension.up.sql
-- 第二階段資料表擴充「草稿」（含 Steps 1–3 對齊 PR #157 的修訂、Wave 2 對齊 Bot 01 權威契約的修訂）：截至提交時【尚未】套用到 Supabase clcddygkaaqqtsbswgdf。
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
  constraint ai_lawyer_statute_versions_range_chk check (valid_to is null or valid_from is null or valid_to >= valid_from),
  -- 對齊 PR #157：區間採半開 [effective_from, effective_to)，effective_to 不含當天
  effective_from     date generated always as (valid_from) stored,
  effective_to       date generated always as (case when valid_to is null then null else valid_to + 1 end) stored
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
  effective_from date,
  effective_to date,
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
  select s.id, v.id, v.version_label, v.valid_from, v.valid_to, v.effective_from, v.effective_to, v.effective_basis,
         a.id, a.article_key, a.article_no_raw, a.content,
         coalesce(v.official_url, s.official_url), a.content_sha256
  from public.ai_lawyer_statutes s
  join public.ai_lawyer_statute_versions v on v.statute_id = s.id
  join public.ai_lawyer_statute_articles a on a.version_id = v.id
  where s.statute_code = p_statute_code
    and s.jurisdiction_code = p_jurisdiction_code
    and v.valid_from is not null
    and v.valid_from <= p_as_of
    and (v.effective_to is null or p_as_of < v.effective_to)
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

-- =====================================================================
-- 14. 標準 20 欄位、不可覆蓋版本帳本（Steps 1–3；對齊 PR #157 三層資料契約）
--
--   * ai_lawyer_legal_records：每一列是一個「不可變的來源版本紀錄」，直接具備
--     第四章標準 20 欄位：
--       record_id, source_id, jurisdiction, document_type, title, citation,
--       source_url, published_at, retrieved_at, effective_from, effective_to,
--       version_label, license_status, verification_status, content_sha256,
--       ingestion_status, verified_at, verified_by, created_at, updated_at
--     另加 layer（PR #157 三層：FIXED_LEGAL_KNOWLEDGE / LIVE_RESEARCH）、
--     content_text、supersedes_record_id、interval_basis、has_transitional_rules、
--     record_status、metadata。
--   * verification_status 只允許 5 種（第十章）：
--       'CONFIRMED', 'NOT VERIFIED', 'REQUIRES REVIEW', 'REJECTED', 'PENDING'
--     Bot 01 已裁定全專案統一使用上述 5 種含空格字串（CONFIRMED）；
--     PR #157 程式的 VERIFIED / NOT_VERIFIED / REQUIRES_REVIEW / REJECTED 以 view 欄位
--     verification_status_pr157 對照（PENDING 無對應，為 NULL）。
--   * ingestion_status 依 Bot 01 權威契約 legal-version.schema.json：
--       'PENDING', 'INGESTED', 'SKIPPED_DUPLICATE', 'HALTED_VERSION_CONFLICT', 'REJECTED'
--   * 不可覆蓋：BEFORE UPDATE 觸發程序禁止修改內容、雜湊、版本識別、來源與生效起始日；
--     BEFORE DELETE 觸發程序禁止刪除（保存期限或官方要求移除時須另案處理）。
--     updated_at 在允許的狀態更新時自動更新，因此不屬於「不可變」欄位。
--   * 同版本衝突：BEFORE INSERT 觸發程序遇到
--       同一 record_id 但雜湊不同 → 寫入 ai_lawyer_version_conflicts，略過插入；
--       同一 (source_id, jurisdiction, document_type, citation, version_label) 但雜湊不同
--         → 寫入衝突表；新進來的內容以 record_status='QUARANTINED'、
--           verification_status='REQUIRES REVIEW'、ingestion_status='HALTED_VERSION_CONFLICT'
--           隔離保存；既有紀錄完全不修改（Bot 01 權威契約）；
--       同一版本且雜湊相同 → 視為重複，略過插入（冪等）。
--     觸發程序「略過」而不丟出例外，讓衝突紀錄不會因交易回復而消失。
--   * 生效區間採 PR #157 的半開區間 [effective_from, effective_to)。
--   * 未知日期一律 NULL，不得推測。
-- =====================================================================

create table if not exists public.ai_lawyer_legal_records (
  record_id              uuid primary key default gen_random_uuid(),
  source_id              text not null,
  jurisdiction           text not null,
  document_type          text not null,
  title                  text not null,
  citation               text,
  source_url             text not null,
  published_at           date,
  retrieved_at           timestamptz not null,
  effective_from         date,
  effective_to           date,
  version_label          text not null,
  license_status         text not null default 'UNKNOWN',
  verification_status    text not null default 'PENDING',
  content_sha256         text not null,
  ingestion_status       text not null default 'PENDING',
  verified_at            timestamptz,
  verified_by            text,
  created_at             timestamptz not null default now(),
  updated_at             timestamptz not null default now(),
  layer                  text not null default 'FIXED_LEGAL_KNOWLEDGE',
  content_text           text,
  supersedes_record_id   uuid references public.ai_lawyer_legal_records (record_id) on delete restrict,
  interval_basis         text not null default 'unknown',
  has_transitional_rules boolean,
  record_status          text not null default 'ACTIVE',
  citation_key           text generated always as (coalesce(citation, ''::text)) stored,
  metadata               jsonb not null default '{}'::jsonb,
  constraint ai_lawyer_legal_records_verification_chk check (verification_status in ('CONFIRMED', 'NOT VERIFIED', 'REQUIRES REVIEW', 'REJECTED', 'PENDING')),
  constraint ai_lawyer_legal_records_license_chk check (license_status in ('PUBLIC_DOMAIN', 'OPEN_LICENSE', 'LICENSE_REVIEW_REQUIRED', 'RESTRICTED', 'UNKNOWN')),
  constraint ai_lawyer_legal_records_ingestion_chk check (ingestion_status in ('PENDING', 'INGESTED', 'SKIPPED_DUPLICATE', 'HALTED_VERSION_CONFLICT', 'REJECTED')),
  constraint ai_lawyer_legal_records_layer_chk check (layer in ('FIXED_LEGAL_KNOWLEDGE', 'LIVE_RESEARCH')),
  constraint ai_lawyer_legal_records_record_status_chk check (record_status in ('ACTIVE', 'SUPERSEDED', 'RETRACTED', 'QUARANTINED')),
  constraint ai_lawyer_legal_records_interval_basis_chk check (interval_basis in ('official_explicit', 'history_text', 'default_rule', 'unknown')),
  constraint ai_lawyer_legal_records_sha_chk check (content_sha256 ~ '^[0-9a-f]{64}$'),
  constraint ai_lawyer_legal_records_url_chk check (source_url ~ '^https://'),
  constraint ai_lawyer_legal_records_range_chk check (effective_to is null or effective_from is null or effective_to > effective_from),
  constraint ai_lawyer_legal_records_confirmed_chk check (verification_status <> 'CONFIRMED' or (verified_at is not null and verified_by is not null)),
  constraint ai_lawyer_legal_records_supersedes_chk check (supersedes_record_id is null or supersedes_record_id <> record_id)
);
create unique index if not exists ai_lawyer_legal_records_version_uidx
  on public.ai_lawyer_legal_records (source_id, jurisdiction, document_type, citation_key, version_label)
  where record_status <> 'QUARANTINED';
create index if not exists ai_lawyer_legal_records_doc_idx
  on public.ai_lawyer_legal_records (jurisdiction, document_type, citation_key, effective_from);
create index if not exists ai_lawyer_legal_records_pit_idx
  on public.ai_lawyer_legal_records (source_id, effective_from, effective_to);
create index if not exists ai_lawyer_legal_records_sha_idx on public.ai_lawyer_legal_records (content_sha256);
create index if not exists ai_lawyer_legal_records_supersedes_idx
  on public.ai_lawyer_legal_records (supersedes_record_id) where supersedes_record_id is not null;
create index if not exists ai_lawyer_legal_records_review_idx
  on public.ai_lawyer_legal_records (verification_status) where verification_status in ('REQUIRES REVIEW', 'NOT VERIFIED', 'PENDING');
comment on table public.ai_lawyer_legal_records is 'AI LAWYER 不可覆蓋版本帳本：標準 20 欄位；內容與雜湊不可變；新版本以新 record_id 追加';
comment on column public.ai_lawyer_legal_records.effective_to is '半開區間結束日（不含當天），與 PR #157 一致；NULL 表示未記錄結束日';
comment on column public.ai_lawyer_legal_records.has_transitional_rules is '是否有過渡條款／施行法／不溯及既往等需法律審查的規則；NULL 表示未知';

create table if not exists public.ai_lawyer_version_conflicts (
  id                   uuid primary key default gen_random_uuid(),
  existing_record_id   uuid references public.ai_lawyer_legal_records (record_id) on delete restrict,
  incoming_record_id   uuid,
  conflict_type        text not null,
  source_id            text not null,
  jurisdiction         text,
  document_type        text,
  citation             text,
  version_label        text,
  existing_sha256      text,
  incoming_sha256      text not null,
  incoming_source_url  text,
  incoming_retrieved_at timestamptz,
  verification_status  text not null default 'REQUIRES REVIEW',
  ingestion_status     text not null default 'HALTED_VERSION_CONFLICT',
  resolution_note      text,
  resolved_at          timestamptz,
  resolved_by          text,
  created_at           timestamptz not null default now(),
  constraint ai_lawyer_version_conflicts_type_chk check (conflict_type in ('RECORD_ID_HASH_MISMATCH', 'SAME_VERSION_HASH_MISMATCH', 'DUPLICATE_SAME_HASH')),
  constraint ai_lawyer_version_conflicts_verification_chk check (verification_status in ('CONFIRMED', 'NOT VERIFIED', 'REQUIRES REVIEW', 'REJECTED', 'PENDING')),
  constraint ai_lawyer_version_conflicts_ingestion_chk check (ingestion_status in ('PENDING', 'INGESTED', 'SKIPPED_DUPLICATE', 'HALTED_VERSION_CONFLICT', 'REJECTED'))
);
create index if not exists ai_lawyer_version_conflicts_existing_idx on public.ai_lawyer_version_conflicts (existing_record_id);
create index if not exists ai_lawyer_version_conflicts_open_idx on public.ai_lawyer_version_conflicts (created_at) where resolved_at is null;
create index if not exists ai_lawyer_version_conflicts_key_idx on public.ai_lawyer_version_conflicts (source_id, version_label);
comment on table public.ai_lawyer_version_conflicts is 'AI LAWYER 版本衝突紀錄：同版本不同雜湊時停止自動匯入並待人工查證；僅 service_role 可讀寫';

-- 不可變內容保護
create or replace function public.ai_lawyer_guard_legal_record_update()
returns trigger
language plpgsql
security invoker
set search_path = public, pg_temp
as $fn$
begin
  if new.record_id            is distinct from old.record_id
     or new.source_id         is distinct from old.source_id
     or new.jurisdiction      is distinct from old.jurisdiction
     or new.document_type     is distinct from old.document_type
     or new.citation          is distinct from old.citation
     or new.version_label     is distinct from old.version_label
     or new.content_sha256    is distinct from old.content_sha256
     or new.content_text      is distinct from old.content_text
     or new.layer             is distinct from old.layer
     or new.retrieved_at      is distinct from old.retrieved_at
     or new.effective_from    is distinct from old.effective_from
     or new.supersedes_record_id is distinct from old.supersedes_record_id
     or new.created_at        is distinct from old.created_at
  then
    raise exception 'AI_LAWYER_IMMUTABLE_VERSION: 舊版本內容、雜湊、版本識別與生效起始日不可覆寫；請以新的 record_id 追加新版本'
      using errcode = 'check_violation';
  end if;
  new.updated_at := now();
  return new;
end
$fn$;

create or replace function public.ai_lawyer_guard_legal_record_delete()
returns trigger
language plpgsql
security invoker
set search_path = public, pg_temp
as $fn$
begin
  raise exception 'AI_LAWYER_APPEND_ONLY: 歷史版本不可刪除；撤銷或廢止請以 record_status 或新事件記錄'
    using errcode = 'check_violation';
end
$fn$;

-- 同版本衝突攔截（重複略過；衝突內容隔離保存；既有紀錄不修改）
create or replace function public.ai_lawyer_detect_version_conflict()
returns trigger
language plpgsql
security invoker
set search_path = public, pg_temp
as $fn$
declare
  v_existing public.ai_lawyer_legal_records%rowtype;
begin
  -- 隔離保存的衝突副本不再參與比對
  if new.record_status = 'QUARANTINED' then
    return new;
  end if;

  -- 1) 同一 record_id
  select * into v_existing
    from public.ai_lawyer_legal_records
   where record_id = new.record_id;
  if found then
    if v_existing.content_sha256 = new.content_sha256 then
      insert into public.ai_lawyer_version_conflicts
        (existing_record_id, incoming_record_id, conflict_type, source_id, jurisdiction, document_type, citation, version_label,
         existing_sha256, incoming_sha256, incoming_source_url, incoming_retrieved_at, verification_status, ingestion_status)
      values
        (v_existing.record_id, new.record_id, 'DUPLICATE_SAME_HASH', new.source_id, new.jurisdiction, new.document_type, new.citation, new.version_label,
         v_existing.content_sha256, new.content_sha256, new.source_url, new.retrieved_at, 'PENDING', 'SKIPPED_DUPLICATE');
    else
      -- record_id 是主鍵，無法另外保存新內容；只記錄衝突。既有紀錄不修改。
      insert into public.ai_lawyer_version_conflicts
        (existing_record_id, incoming_record_id, conflict_type, source_id, jurisdiction, document_type, citation, version_label,
         existing_sha256, incoming_sha256, incoming_source_url, incoming_retrieved_at, verification_status, ingestion_status)
      values
        (v_existing.record_id, new.record_id, 'RECORD_ID_HASH_MISMATCH', new.source_id, new.jurisdiction, new.document_type, new.citation, new.version_label,
         v_existing.content_sha256, new.content_sha256, new.source_url, new.retrieved_at, 'REQUIRES REVIEW', 'HALTED_VERSION_CONFLICT');
    end if;
    return null;
  end if;

  -- 2) 同一版本識別（不含隔離副本）
  select * into v_existing
    from public.ai_lawyer_legal_records
   where source_id = new.source_id
     and jurisdiction = new.jurisdiction
     and document_type = new.document_type
     and citation_key = coalesce(new.citation, ''::text)
     and version_label = new.version_label
     and record_status <> 'QUARANTINED'
   limit 1;
  if found then
    if v_existing.content_sha256 = new.content_sha256 then
      insert into public.ai_lawyer_version_conflicts
        (existing_record_id, incoming_record_id, conflict_type, source_id, jurisdiction, document_type, citation, version_label,
         existing_sha256, incoming_sha256, incoming_source_url, incoming_retrieved_at, verification_status, ingestion_status)
      values
        (v_existing.record_id, new.record_id, 'DUPLICATE_SAME_HASH', new.source_id, new.jurisdiction, new.document_type, new.citation, new.version_label,
         v_existing.content_sha256, new.content_sha256, new.source_url, new.retrieved_at, 'PENDING', 'SKIPPED_DUPLICATE');
      return null;
    end if;

    insert into public.ai_lawyer_version_conflicts
      (existing_record_id, incoming_record_id, conflict_type, source_id, jurisdiction, document_type, citation, version_label,
       existing_sha256, incoming_sha256, incoming_source_url, incoming_retrieved_at, verification_status, ingestion_status)
    values
      (v_existing.record_id, new.record_id, 'SAME_VERSION_HASH_MISMATCH', new.source_id, new.jurisdiction, new.document_type, new.citation, new.version_label,
       v_existing.content_sha256, new.content_sha256, new.source_url, new.retrieved_at, 'REQUIRES REVIEW', 'HALTED_VERSION_CONFLICT');

    -- 相同的衝突內容已隔離保存過 → 不重複保存
    if exists (
      select 1 from public.ai_lawyer_legal_records q
       where q.source_id = new.source_id
         and q.jurisdiction = new.jurisdiction
         and q.document_type = new.document_type
         and q.citation_key = coalesce(new.citation, ''::text)
         and q.version_label = new.version_label
         and q.record_status = 'QUARANTINED'
         and q.content_sha256 = new.content_sha256
    ) then
      return null;
    end if;

    -- 新進來的內容以隔離狀態保存；既有紀錄完全不修改
    new.record_status := 'QUARANTINED';
    new.verification_status := 'REQUIRES REVIEW';
    new.ingestion_status := 'HALTED_VERSION_CONFLICT';
    new.verified_at := null;
    new.verified_by := null;
    return new;
  end if;

  return new;
end
$fn$;

drop trigger if exists ai_lawyer_legal_records_conflict_bi on public.ai_lawyer_legal_records;
create trigger ai_lawyer_legal_records_conflict_bi
  before insert on public.ai_lawyer_legal_records
  for each row execute function public.ai_lawyer_detect_version_conflict();

drop trigger if exists ai_lawyer_legal_records_immutable_bu on public.ai_lawyer_legal_records;
create trigger ai_lawyer_legal_records_immutable_bu
  before update on public.ai_lawyer_legal_records
  for each row execute function public.ai_lawyer_guard_legal_record_update();

drop trigger if exists ai_lawyer_legal_records_append_only_bd on public.ai_lawyer_legal_records;
create trigger ai_lawyer_legal_records_append_only_bd
  before delete on public.ai_lawyer_legal_records
  for each row execute function public.ai_lawyer_guard_legal_record_delete();

-- 標準 20 欄位檢視（security_invoker），附 PR #157 狀態對照
create or replace view public.ai_lawyer_legal_records_v
with (security_invoker = true) as
select
  r.record_id,
  r.source_id,
  r.jurisdiction,
  r.document_type,
  r.title,
  r.citation,
  r.source_url,
  r.published_at,
  r.retrieved_at,
  r.effective_from,
  r.effective_to,
  r.version_label,
  r.license_status,
  r.verification_status,
  r.content_sha256,
  r.ingestion_status,
  r.verified_at,
  r.verified_by,
  r.created_at,
  r.updated_at,
  r.layer,
  r.record_status,
  r.supersedes_record_id,
  r.interval_basis,
  r.has_transitional_rules,
  case r.verification_status
    when 'CONFIRMED' then 'VERIFIED'
    when 'NOT VERIFIED' then 'NOT_VERIFIED'
    when 'REQUIRES REVIEW' then 'REQUIRES_REVIEW'
    when 'REJECTED' then 'REJECTED'
    else null
  end as verification_status_pr157
from public.ai_lawyer_legal_records r;

-- 指定日期適用版本（半開區間；不猜測）
--   回傳一列：
--     verification_status = 'CONFIRMED' 只有在恰有一個版本涵蓋該日、該版本本身為 CONFIRMED、
--       且 has_transitional_rules = false 時；
--     其餘情況（找不到、日期未知、多重命中、過渡條款未知或存在）一律 'NOT VERIFIED'，
--       並以 reason 說明；多重命中時不回傳 record_id。
create or replace function public.ai_lawyer_legal_record_at(
  p_source_id text,
  p_as_of date,
  p_citation text default null
)
returns table (
  record_id uuid,
  version_label text,
  effective_from date,
  effective_to date,
  content_sha256 text,
  verification_status text,
  reason text,
  match_count integer
)
language plpgsql
stable
security invoker
set search_path = public, pg_temp
as $fn$
declare
  v_count integer;
  v_unknown integer;
  v_rec public.ai_lawyer_legal_records%rowtype;
begin
  if p_as_of is null then
    return query select null::uuid, null::text, null::date, null::date, null::text, 'NOT VERIFIED'::text, 'AS_OF_DATE_MISSING'::text, 0;
    return;
  end if;

  select count(*) into v_unknown
    from public.ai_lawyer_legal_records r
   where r.source_id = p_source_id
     and r.layer = 'FIXED_LEGAL_KNOWLEDGE'
     and (p_citation is null or r.citation_key = p_citation)
     and r.effective_from is null
     and r.record_status not in ('RETRACTED', 'QUARANTINED');

  select count(*) into v_count
    from public.ai_lawyer_legal_records r
   where r.source_id = p_source_id
     and r.layer = 'FIXED_LEGAL_KNOWLEDGE'
     and (p_citation is null or r.citation_key = p_citation)
     and r.record_status not in ('RETRACTED', 'QUARANTINED')
     and r.effective_from is not null
     and r.effective_from <= p_as_of
     and (r.effective_to is null or p_as_of < r.effective_to);

  if v_count = 0 then
    return query select null::uuid, null::text, null::date, null::date, null::text, 'NOT VERIFIED'::text,
      case when v_unknown > 0 then 'EFFECTIVE_DATE_UNKNOWN' else 'NO_EFFECTIVE_VERSION_FOUND' end, 0;
    return;
  end if;

  if v_count > 1 then
    return query select null::uuid, null::text, null::date, null::date, null::text, 'NOT VERIFIED'::text, 'AMBIGUOUS_EFFECTIVE_VERSION'::text, v_count;
    return;
  end if;

  select r.* into v_rec
    from public.ai_lawyer_legal_records r
   where r.source_id = p_source_id
     and r.layer = 'FIXED_LEGAL_KNOWLEDGE'
     and (p_citation is null or r.citation_key = p_citation)
     and r.record_status not in ('RETRACTED', 'QUARANTINED')
     and r.effective_from is not null
     and r.effective_from <= p_as_of
     and (r.effective_to is null or p_as_of < r.effective_to);

  if v_unknown > 0 then
    return query select v_rec.record_id, v_rec.version_label, v_rec.effective_from, v_rec.effective_to, v_rec.content_sha256,
      'NOT VERIFIED'::text, 'OTHER_VERSION_EFFECTIVE_DATE_UNKNOWN'::text, v_count;
    return;
  end if;

  if exists (select 1 from public.ai_lawyer_version_conflicts c where c.existing_record_id = v_rec.record_id and c.conflict_type <> 'DUPLICATE_SAME_HASH' and c.resolved_at is null) or v_rec.verification_status in ('REQUIRES REVIEW', 'REJECTED') then
    return query select v_rec.record_id, v_rec.version_label, v_rec.effective_from, v_rec.effective_to, v_rec.content_sha256,
      'NOT VERIFIED'::text, 'SOURCE_REQUIRES_REVIEW'::text, v_count;
    return;
  end if;

  if v_rec.has_transitional_rules is distinct from false then
    return query select v_rec.record_id, v_rec.version_label, v_rec.effective_from, v_rec.effective_to, v_rec.content_sha256,
      'NOT VERIFIED'::text,
      case when v_rec.has_transitional_rules then 'TRANSITIONAL_RULES_REQUIRE_REVIEW' else 'TRANSITIONAL_RULES_UNKNOWN' end, v_count;
    return;
  end if;

  if v_rec.verification_status <> 'CONFIRMED' then
    return query select v_rec.record_id, v_rec.version_label, v_rec.effective_from, v_rec.effective_to, v_rec.content_sha256,
      'NOT VERIFIED'::text, 'SOURCE_NOT_VERIFIED'::text, v_count;
    return;
  end if;

  return query select v_rec.record_id, v_rec.version_label, v_rec.effective_from, v_rec.effective_to, v_rec.content_sha256,
    'CONFIRMED'::text, null::text, v_count;
end
$fn$;

-- RLS 與權限
alter table public.ai_lawyer_legal_records     enable row level security;
alter table public.ai_lawyer_version_conflicts enable row level security;

drop policy if exists ai_lawyer_legal_records_public_read on public.ai_lawyer_legal_records;
create policy ai_lawyer_legal_records_public_read on public.ai_lawyer_legal_records
  for select to anon, authenticated
  using (record_status <> 'QUARANTINED' and license_status in ('PUBLIC_DOMAIN', 'OPEN_LICENSE'));

-- 衝突表不建立 anon / authenticated policy（僅 service_role）

revoke all on public.ai_lawyer_legal_records, public.ai_lawyer_version_conflicts from anon, authenticated;
grant select on public.ai_lawyer_legal_records to anon, authenticated;
grant select on public.ai_lawyer_legal_records_v to anon, authenticated;

revoke all on function public.ai_lawyer_legal_record_at(text, date, text) from public;
grant execute on function public.ai_lawyer_legal_record_at(text, date, text) to anon, authenticated, service_role;
revoke all on function public.ai_lawyer_guard_legal_record_update() from public, anon, authenticated;
revoke all on function public.ai_lawyer_guard_legal_record_delete() from public, anon, authenticated;
revoke all on function public.ai_lawyer_detect_version_conflict() from public, anon, authenticated;

commit;
