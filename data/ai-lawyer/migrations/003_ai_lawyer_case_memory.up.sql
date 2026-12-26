-- =====================================================================
-- AIVAULT AI LAWYER — Bot 02（Wave 3）
-- 003 第三層案件記憶（CASE_MEMORY）隔離與稽核資料層草稿
-- 截至提交時【尚未】套用到 Supabase clcddygkaaqqtsbswgdf。
--
-- 前置：001_ai_lawyer_schema_extension.up.sql（002 搜尋索引可先可後，彼此獨立）。
-- 對齊 Bot 01 契約（origin/feat/ai-lawyer-step1-3-integration）：
--   * three-layer-knowledge.schema.json CaseMemoryRecord：case_id、owner_id（= auth.uid()）、
--     item_type、version_no、supersedes_item_id、correction_reason、confidentiality_level。
--     本檔以 user_id 欄位保存擁有者，並提供 owner_id 產生欄位（= user_id）對齊契約名稱。
--   * reasoning-and-debate.schema.json DebateRound：round 1–6、name、input、output、citations、
--     revision_reason、execution_status（第 5 輪 revision_reason 必填）。
--   * Bot 04 三層證據：DISPLAY_IMAGE → OCR_RESULT → CONFIRMED_EVIDENCE；
--     只有使用者明確確認才能成為 CONFIRMED_EVIDENCE，不能從 DISPLAY_IMAGE 直接確認。
--
-- 隔離：case_id + user_id 雙重隔離。
--   * 子資料表以 (case_id, user_id) 複合外鍵指向案件，資料庫層禁止把資料掛到別人的案件。
--   * RLS 全部 TO authenticated，條件為 (select auth.uid()) = user_id 且案件屬於本人。
--   * UPDATE 同時有 USING 與 WITH CHECK。不使用 auth.role()，不使用 SECURITY DEFINER。
-- 全部 if not exists / create or replace / drop policy if exists，可重複執行。
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. 案件
-- ---------------------------------------------------------------------
create table if not exists public.ai_lawyer_cases (
  id                    uuid primary key default gen_random_uuid(),
  user_id               uuid not null,
  owner_id              uuid generated always as (user_id) stored,
  case_no               text,
  title                 text not null,
  case_type             text,
  jurisdiction          text not null default 'TW',
  status                text not null default 'open',
  confidentiality_level text not null default 'CONFIDENTIAL',
  metadata              jsonb not null default '{}'::jsonb,
  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now(),
  constraint ai_lawyer_cases_id_user_uq unique (id, user_id),
  constraint ai_lawyer_cases_status_chk check (status in ('open', 'closed', 'archived')),
  constraint ai_lawyer_cases_conf_chk check (confidentiality_level in ('CONFIDENTIAL', 'RESTRICTED', 'INTERNAL'))
);
create index if not exists ai_lawyer_cases_user_idx on public.ai_lawyer_cases (user_id, created_at desc);
comment on table public.ai_lawyer_cases is 'AI LAWYER 第三層案件記憶：案件主檔；user_id 為擁有者（= auth.uid()），owner_id 為契約名稱對照欄位';

-- ---------------------------------------------------------------------
-- 2. 案件事實（版本化，不覆蓋）
-- ---------------------------------------------------------------------
create table if not exists public.ai_lawyer_case_facts (
  id                    uuid primary key default gen_random_uuid(),
  case_id               uuid not null,
  user_id               uuid not null,
  owner_id              uuid generated always as (user_id) stored,
  item_type             text not null default 'narrative',
  fact_text             text not null,
  fact_date             date,
  source_note           text,
  version_no            integer not null default 1,
  supersedes_item_id    uuid references public.ai_lawyer_case_facts (id) on delete restrict,
  correction_reason     text,
  comparison_relation   text,
  confidentiality_level text not null default 'CONFIDENTIAL',
  content_sha256        text not null,
  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now(),
  constraint ai_lawyer_case_facts_case_fk foreign key (case_id, user_id)
    references public.ai_lawyer_cases (id, user_id) on delete cascade,
  constraint ai_lawyer_case_facts_type_chk check (item_type in ('narrative', 'interview', 'transcript', 'timeline', 'party', 'issue')),
  constraint ai_lawyer_case_facts_version_chk check (version_no >= 1),
  constraint ai_lawyer_case_facts_relation_chk check (comparison_relation is null or comparison_relation in ('NEW', 'SUPPLEMENT', 'CHANGE', 'CONTRADICTION', 'DUPLICATE')),
  constraint ai_lawyer_case_facts_conf_chk check (confidentiality_level in ('CONFIDENTIAL', 'RESTRICTED', 'INTERNAL')),
  constraint ai_lawyer_case_facts_sha_chk check (content_sha256 ~ '^[0-9a-f]{64}$')
);
create index if not exists ai_lawyer_case_facts_case_idx on public.ai_lawyer_case_facts (case_id, user_id, created_at);

-- ---------------------------------------------------------------------
-- 3. 三層證據
-- ---------------------------------------------------------------------
create table if not exists public.ai_lawyer_case_evidence (
  id                    uuid primary key default gen_random_uuid(),
  case_id               uuid not null,
  user_id               uuid not null,
  owner_id              uuid generated always as (user_id) stored,
  evidence_tier         text not null default 'DISPLAY_IMAGE',
  file_name             text,
  storage_path          text,
  display_note          text,
  ocr_text              text,
  confirmed_text        text,
  confirmed_by_user     uuid,
  confirmed_at          timestamptz,
  tier_history          jsonb not null default '[]'::jsonb,
  confidentiality_level text not null default 'CONFIDENTIAL',
  content_sha256        text,
  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now(),
  constraint ai_lawyer_case_evidence_case_fk foreign key (case_id, user_id)
    references public.ai_lawyer_cases (id, user_id) on delete cascade,
  constraint ai_lawyer_case_evidence_tier_chk check (evidence_tier in ('DISPLAY_IMAGE', 'OCR_RESULT', 'CONFIRMED_EVIDENCE')),
  constraint ai_lawyer_case_evidence_confirmed_chk check (
    evidence_tier <> 'CONFIRMED_EVIDENCE'
    or (confirmed_by_user is not null and confirmed_at is not null and confirmed_by_user = user_id)
  ),
  constraint ai_lawyer_case_evidence_conf_chk check (confidentiality_level in ('CONFIDENTIAL', 'RESTRICTED', 'INTERNAL')),
  constraint ai_lawyer_case_evidence_sha_chk check (content_sha256 is null or content_sha256 ~ '^[0-9a-f]{64}$')
);
create index if not exists ai_lawyer_case_evidence_case_idx on public.ai_lawyer_case_evidence (case_id, user_id, evidence_tier);

-- 證據層級轉換規則（觸發器，security invoker）
create or replace function public.ai_lawyer_guard_evidence_tier()
returns trigger
language plpgsql
security invoker
set search_path = public, pg_temp
as $fn$
begin
  if tg_op = 'INSERT' then
    if new.evidence_tier = 'CONFIRMED_EVIDENCE' then
      raise exception 'AI_LAWYER_EVIDENCE_CONFIRM_REQUIRES_OCR_RESULT' using errcode = '23514';
    end if;
    new.confirmed_by_user := null;
    new.confirmed_at := null;
    return new;
  end if;

  if new.case_id <> old.case_id or new.user_id <> old.user_id then
    raise exception 'AI_LAWYER_CASE_OR_OWNER_IMMUTABLE' using errcode = '23514';
  end if;

  if new.evidence_tier <> old.evidence_tier then
    if new.evidence_tier = 'CONFIRMED_EVIDENCE' then
      if old.evidence_tier <> 'OCR_RESULT' then
        raise exception 'AI_LAWYER_EVIDENCE_CONFIRM_REQUIRES_OCR_RESULT' using errcode = '23514';
      end if;
      if new.confirmed_by_user is null or new.confirmed_at is null then
        raise exception 'AI_LAWYER_EVIDENCE_CONFIRM_REQUIRES_USER_CONFIRMATION' using errcode = '23514';
      end if;
      if new.confirmed_by_user <> new.user_id then
        raise exception 'AI_LAWYER_EVIDENCE_CONFIRM_MUST_BE_OWNER' using errcode = '23514';
      end if;
    else
      -- 撤回確認或退回展示層：清除確認資訊
      new.confirmed_by_user := null;
      new.confirmed_at := null;
    end if;
    new.tier_history := coalesce(old.tier_history, '[]'::jsonb) || jsonb_build_array(jsonb_build_object(
      'from', old.evidence_tier, 'to', new.evidence_tier, 'at', now(),
      'confirmed_by_user', case when new.evidence_tier = 'CONFIRMED_EVIDENCE' then new.confirmed_by_user else null end));
  elsif old.evidence_tier = 'CONFIRMED_EVIDENCE' then
    -- 已確認證據的確認資訊不可被改寫
    new.confirmed_by_user := old.confirmed_by_user;
    new.confirmed_at := old.confirmed_at;
  end if;
  new.updated_at := now();
  return new;
end
$fn$;

drop trigger if exists ai_lawyer_case_evidence_tier_biu on public.ai_lawyer_case_evidence;
create trigger ai_lawyer_case_evidence_tier_biu
  before insert or update on public.ai_lawyer_case_evidence
  for each row execute function public.ai_lawyer_guard_evidence_tier();

-- ---------------------------------------------------------------------
-- 4. 六輪攻防紀錄
-- ---------------------------------------------------------------------
create table if not exists public.ai_lawyer_case_debate_rounds (
  id                    uuid primary key default gen_random_uuid(),
  case_id               uuid not null,
  user_id               uuid not null,
  owner_id              uuid generated always as (user_id) stored,
  debate_id             uuid not null,
  round                 integer not null,
  name                  text not null,
  input                 jsonb not null default '{}'::jsonb,
  output                jsonb not null default '{}'::jsonb,
  citations             jsonb not null default '[]'::jsonb,
  revision_reason       text,
  execution_status      text not null,
  confidentiality_level text not null default 'CONFIDENTIAL',
  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now(),
  constraint ai_lawyer_case_debate_rounds_case_fk foreign key (case_id, user_id)
    references public.ai_lawyer_cases (id, user_id) on delete cascade,
  constraint ai_lawyer_case_debate_rounds_uq unique (debate_id, round),
  constraint ai_lawyer_case_debate_rounds_round_chk check (round between 1 and 6),
  constraint ai_lawyer_case_debate_rounds_exec_chk check (execution_status in ('MODEL_AVAILABLE', 'MODEL_UNAVAILABLE', 'RULE_ONLY', 'STRUCTURAL_OFFLINE', 'REQUIRES_REVIEW')),
  constraint ai_lawyer_case_debate_rounds_rev5_chk check (round <> 5 or (revision_reason is not null and btrim(revision_reason) <> '')),
  constraint ai_lawyer_case_debate_rounds_conf_chk check (confidentiality_level in ('CONFIDENTIAL', 'RESTRICTED', 'INTERNAL'))
);
create index if not exists ai_lawyer_case_debate_rounds_case_idx on public.ai_lawyer_case_debate_rounds (case_id, user_id, debate_id, round);
comment on column public.ai_lawyer_case_debate_rounds.name is '1 正方主張、2 反方攻擊、3 法院角度審查、4 證據重新檢查、5 策略修正、6 最終整合';

-- ---------------------------------------------------------------------
-- 5. 案件引用驗證稽核軌跡（只追加）
-- ---------------------------------------------------------------------
create table if not exists public.ai_lawyer_case_citation_audits (
  id                    uuid primary key default gen_random_uuid(),
  case_id               uuid not null,
  user_id               uuid not null,
  owner_id              uuid generated always as (user_id) stored,
  citation_text         text not null,
  as_of_date            date,
  record_id             uuid,
  version_label         text,
  source_url            text,
  content_sha256        text,
  verification_status   text not null,
  reason_code           text,
  checked_by            text not null default 'rule',
  created_at            timestamptz not null default now(),
  constraint ai_lawyer_case_citation_audits_case_fk foreign key (case_id, user_id)
    references public.ai_lawyer_cases (id, user_id) on delete cascade,
  constraint ai_lawyer_case_citation_audits_ver_chk check (verification_status in ('CONFIRMED', 'NOT VERIFIED', 'REQUIRES REVIEW', 'REJECTED', 'PENDING')),
  constraint ai_lawyer_case_citation_audits_sha_chk check (content_sha256 is null or content_sha256 ~ '^[0-9a-f]{64}$')
);
create index if not exists ai_lawyer_case_citation_audits_case_idx on public.ai_lawyer_case_citation_audits (case_id, user_id, created_at);

create or replace function public.ai_lawyer_guard_citation_audit_append_only()
returns trigger
language plpgsql
security invoker
set search_path = public, pg_temp
as $fn$
begin
  raise exception 'AI_LAWYER_CITATION_AUDIT_APPEND_ONLY' using errcode = '23514';
end
$fn$;

drop trigger if exists ai_lawyer_case_citation_audits_append_only on public.ai_lawyer_case_citation_audits;
create trigger ai_lawyer_case_citation_audits_append_only
  before update on public.ai_lawyer_case_citation_audits
  for each row execute function public.ai_lawyer_guard_citation_audit_append_only();

-- ---------------------------------------------------------------------
-- 6. RLS
-- ---------------------------------------------------------------------
alter table public.ai_lawyer_cases                 enable row level security;
alter table public.ai_lawyer_case_facts            enable row level security;
alter table public.ai_lawyer_case_evidence         enable row level security;
alter table public.ai_lawyer_case_debate_rounds    enable row level security;
alter table public.ai_lawyer_case_citation_audits  enable row level security;

revoke all on public.ai_lawyer_cases, public.ai_lawyer_case_facts, public.ai_lawyer_case_evidence,
  public.ai_lawyer_case_debate_rounds, public.ai_lawyer_case_citation_audits from anon;
grant select, insert, update, delete on public.ai_lawyer_cases, public.ai_lawyer_case_facts,
  public.ai_lawyer_case_evidence, public.ai_lawyer_case_debate_rounds to authenticated;
grant select, insert on public.ai_lawyer_case_citation_audits to authenticated;

-- 案件
drop policy if exists ai_lawyer_cases_owner_select on public.ai_lawyer_cases;
create policy ai_lawyer_cases_owner_select on public.ai_lawyer_cases
  for select to authenticated using ((select auth.uid()) = user_id);
drop policy if exists ai_lawyer_cases_owner_insert on public.ai_lawyer_cases;
create policy ai_lawyer_cases_owner_insert on public.ai_lawyer_cases
  for insert to authenticated with check ((select auth.uid()) = user_id);
drop policy if exists ai_lawyer_cases_owner_update on public.ai_lawyer_cases;
create policy ai_lawyer_cases_owner_update on public.ai_lawyer_cases
  for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
drop policy if exists ai_lawyer_cases_owner_delete on public.ai_lawyer_cases;
create policy ai_lawyer_cases_owner_delete on public.ai_lawyer_cases
  for delete to authenticated using ((select auth.uid()) = user_id);

-- 子資料表：本人 + 案件屬於本人
drop policy if exists ai_lawyer_case_facts_owner_select on public.ai_lawyer_case_facts;
create policy ai_lawyer_case_facts_owner_select on public.ai_lawyer_case_facts
  for select to authenticated using (
    (select auth.uid()) = user_id
    and exists (select 1 from public.ai_lawyer_cases c where c.id = ai_lawyer_case_facts.case_id and c.user_id = (select auth.uid()))
  );
drop policy if exists ai_lawyer_case_facts_owner_insert on public.ai_lawyer_case_facts;
create policy ai_lawyer_case_facts_owner_insert on public.ai_lawyer_case_facts
  for insert to authenticated with check (
    (select auth.uid()) = user_id
    and exists (select 1 from public.ai_lawyer_cases c where c.id = ai_lawyer_case_facts.case_id and c.user_id = (select auth.uid()))
  );
drop policy if exists ai_lawyer_case_facts_owner_update on public.ai_lawyer_case_facts;
create policy ai_lawyer_case_facts_owner_update on public.ai_lawyer_case_facts
  for update to authenticated using (
    (select auth.uid()) = user_id
    and exists (select 1 from public.ai_lawyer_cases c where c.id = ai_lawyer_case_facts.case_id and c.user_id = (select auth.uid()))
  ) with check (
    (select auth.uid()) = user_id
    and exists (select 1 from public.ai_lawyer_cases c where c.id = ai_lawyer_case_facts.case_id and c.user_id = (select auth.uid()))
  );
drop policy if exists ai_lawyer_case_facts_owner_delete on public.ai_lawyer_case_facts;
create policy ai_lawyer_case_facts_owner_delete on public.ai_lawyer_case_facts
  for delete to authenticated using (
    (select auth.uid()) = user_id
    and exists (select 1 from public.ai_lawyer_cases c where c.id = ai_lawyer_case_facts.case_id and c.user_id = (select auth.uid()))
  );

drop policy if exists ai_lawyer_case_evidence_owner_select on public.ai_lawyer_case_evidence;
create policy ai_lawyer_case_evidence_owner_select on public.ai_lawyer_case_evidence
  for select to authenticated using (
    (select auth.uid()) = user_id
    and exists (select 1 from public.ai_lawyer_cases c where c.id = ai_lawyer_case_evidence.case_id and c.user_id = (select auth.uid()))
  );
drop policy if exists ai_lawyer_case_evidence_owner_insert on public.ai_lawyer_case_evidence;
create policy ai_lawyer_case_evidence_owner_insert on public.ai_lawyer_case_evidence
  for insert to authenticated with check (
    (select auth.uid()) = user_id
    and exists (select 1 from public.ai_lawyer_cases c where c.id = ai_lawyer_case_evidence.case_id and c.user_id = (select auth.uid()))
  );
drop policy if exists ai_lawyer_case_evidence_owner_update on public.ai_lawyer_case_evidence;
create policy ai_lawyer_case_evidence_owner_update on public.ai_lawyer_case_evidence
  for update to authenticated using (
    (select auth.uid()) = user_id
    and exists (select 1 from public.ai_lawyer_cases c where c.id = ai_lawyer_case_evidence.case_id and c.user_id = (select auth.uid()))
  ) with check (
    (select auth.uid()) = user_id
    and exists (select 1 from public.ai_lawyer_cases c where c.id = ai_lawyer_case_evidence.case_id and c.user_id = (select auth.uid()))
  );
drop policy if exists ai_lawyer_case_evidence_owner_delete on public.ai_lawyer_case_evidence;
create policy ai_lawyer_case_evidence_owner_delete on public.ai_lawyer_case_evidence
  for delete to authenticated using (
    (select auth.uid()) = user_id
    and exists (select 1 from public.ai_lawyer_cases c where c.id = ai_lawyer_case_evidence.case_id and c.user_id = (select auth.uid()))
  );

drop policy if exists ai_lawyer_case_debate_rounds_owner_select on public.ai_lawyer_case_debate_rounds;
create policy ai_lawyer_case_debate_rounds_owner_select on public.ai_lawyer_case_debate_rounds
  for select to authenticated using (
    (select auth.uid()) = user_id
    and exists (select 1 from public.ai_lawyer_cases c where c.id = ai_lawyer_case_debate_rounds.case_id and c.user_id = (select auth.uid()))
  );
drop policy if exists ai_lawyer_case_debate_rounds_owner_insert on public.ai_lawyer_case_debate_rounds;
create policy ai_lawyer_case_debate_rounds_owner_insert on public.ai_lawyer_case_debate_rounds
  for insert to authenticated with check (
    (select auth.uid()) = user_id
    and exists (select 1 from public.ai_lawyer_cases c where c.id = ai_lawyer_case_debate_rounds.case_id and c.user_id = (select auth.uid()))
  );
drop policy if exists ai_lawyer_case_debate_rounds_owner_update on public.ai_lawyer_case_debate_rounds;
create policy ai_lawyer_case_debate_rounds_owner_update on public.ai_lawyer_case_debate_rounds
  for update to authenticated using (
    (select auth.uid()) = user_id
    and exists (select 1 from public.ai_lawyer_cases c where c.id = ai_lawyer_case_debate_rounds.case_id and c.user_id = (select auth.uid()))
  ) with check (
    (select auth.uid()) = user_id
    and exists (select 1 from public.ai_lawyer_cases c where c.id = ai_lawyer_case_debate_rounds.case_id and c.user_id = (select auth.uid()))
  );
drop policy if exists ai_lawyer_case_debate_rounds_owner_delete on public.ai_lawyer_case_debate_rounds;
create policy ai_lawyer_case_debate_rounds_owner_delete on public.ai_lawyer_case_debate_rounds
  for delete to authenticated using (
    (select auth.uid()) = user_id
    and exists (select 1 from public.ai_lawyer_cases c where c.id = ai_lawyer_case_debate_rounds.case_id and c.user_id = (select auth.uid()))
  );

-- 稽核軌跡：只可讀、只可追加
drop policy if exists ai_lawyer_case_citation_audits_owner_select on public.ai_lawyer_case_citation_audits;
create policy ai_lawyer_case_citation_audits_owner_select on public.ai_lawyer_case_citation_audits
  for select to authenticated using (
    (select auth.uid()) = user_id
    and exists (select 1 from public.ai_lawyer_cases c where c.id = ai_lawyer_case_citation_audits.case_id and c.user_id = (select auth.uid()))
  );
drop policy if exists ai_lawyer_case_citation_audits_owner_insert on public.ai_lawyer_case_citation_audits;
create policy ai_lawyer_case_citation_audits_owner_insert on public.ai_lawyer_case_citation_audits
  for insert to authenticated with check (
    (select auth.uid()) = user_id
    and exists (select 1 from public.ai_lawyer_cases c where c.id = ai_lawyer_case_citation_audits.case_id and c.user_id = (select auth.uid()))
  );
