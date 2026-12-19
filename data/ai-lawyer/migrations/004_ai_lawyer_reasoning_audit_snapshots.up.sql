-- =====================================================================
-- AIVAULT AI LAWYER — Bot 02（Wave 5）
-- 004 不可變推理稽核快照（append-only）
-- 草稿：尚未套用到任何正式 Supabase。需開創者授權後才可套用。
-- 前置：003（ai_lawyer_cases、複合唯一鍵 (id, user_id)）。
-- 欄位對齊 Bot 03 modules/ai-lawyer/reasoning/audit/reasoning-audit-log.mjs：
--   snapshot_version = 'reasoning-audit-snapshot-v1'；snapshot_sha256 = SHA-256(排序鍵標準 JSON(快照去掉 snapshot_sha256))。
-- 可重複執行（if not exists / create or replace / drop ... if exists）。不修改 001–003 物件，不動 dark_star_legal_*。
-- =====================================================================
begin;

create table if not exists public.ai_lawyer_reasoning_audit_snapshots (
  id                    uuid primary key default gen_random_uuid(),
  case_id               uuid not null,
  user_id               uuid not null,
  owner_id              uuid generated always as (user_id) stored,
  snapshot_version      text not null,
  snapshot_payload      jsonb not null,
  snapshot_sha256       text not null,
  snapshot_case_id      text,
  jurisdiction          text,
  execution_status      text,
  verification_status   text not null default 'NOT VERIFIED',
  pii_masked            boolean,
  generated_at          text,
  created_at            timestamptz not null default now(),
  constraint ai_lawyer_reasoning_audit_snapshots_case_fk foreign key (case_id, user_id)
    references public.ai_lawyer_cases (id, user_id) on delete restrict,
  constraint ai_lawyer_reasoning_audit_snapshots_sha_chk check (snapshot_sha256 ~ '^[0-9a-f]{64}$'),
  constraint ai_lawyer_reasoning_audit_snapshots_payload_chk check (jsonb_typeof(snapshot_payload) = 'object'),
  constraint ai_lawyer_reasoning_audit_snapshots_ver_chk check (verification_status in ('CONFIRMED', 'NOT VERIFIED', 'REQUIRES REVIEW', 'REJECTED', 'PENDING')),
  constraint ai_lawyer_reasoning_audit_snapshots_uq unique (case_id, user_id, snapshot_sha256)
);
create index if not exists ai_lawyer_reasoning_audit_snapshots_case_idx
  on public.ai_lawyer_reasoning_audit_snapshots (case_id, user_id, created_at);
comment on table public.ai_lawyer_reasoning_audit_snapshots is 'AI LAWYER 不可變推理稽核快照：只追加；UPDATE / DELETE 由觸發器拒絕；SHA-256 由寫入端以標準 JSON 重算比對';

create or replace function public.ai_lawyer_guard_reasoning_audit_snapshot_immutable()
returns trigger
language plpgsql
security invoker
set search_path = public, pg_temp
as $fn$
begin
  raise exception 'AI_LAWYER_IMMUTABLE_AUDIT_SNAPSHOT: 推理稽核快照只可追加，不可修改或刪除'
    using errcode = '23514';
end
$fn$;

drop trigger if exists ai_lawyer_reasoning_audit_snapshots_immutable on public.ai_lawyer_reasoning_audit_snapshots;
create trigger ai_lawyer_reasoning_audit_snapshots_immutable
  before update or delete on public.ai_lawyer_reasoning_audit_snapshots
  for each row execute function public.ai_lawyer_guard_reasoning_audit_snapshot_immutable();

alter table public.ai_lawyer_reasoning_audit_snapshots enable row level security;

revoke all on public.ai_lawyer_reasoning_audit_snapshots from anon;
revoke all on public.ai_lawyer_reasoning_audit_snapshots from authenticated;
grant select, insert on public.ai_lawyer_reasoning_audit_snapshots to authenticated;

drop policy if exists ai_lawyer_reasoning_audit_snapshots_owner_select on public.ai_lawyer_reasoning_audit_snapshots;
create policy ai_lawyer_reasoning_audit_snapshots_owner_select on public.ai_lawyer_reasoning_audit_snapshots
  for select to authenticated using (
    (select auth.uid()) = user_id
    and exists (select 1 from public.ai_lawyer_cases c where c.id = ai_lawyer_reasoning_audit_snapshots.case_id and c.user_id = (select auth.uid()))
  );
drop policy if exists ai_lawyer_reasoning_audit_snapshots_owner_insert on public.ai_lawyer_reasoning_audit_snapshots;
create policy ai_lawyer_reasoning_audit_snapshots_owner_insert on public.ai_lawyer_reasoning_audit_snapshots
  for insert to authenticated with check (
    (select auth.uid()) = user_id
    and exists (select 1 from public.ai_lawyer_cases c where c.id = ai_lawyer_reasoning_audit_snapshots.case_id and c.user_id = (select auth.uid()))
  );

revoke all on function public.ai_lawyer_guard_reasoning_audit_snapshot_immutable() from public, anon, authenticated;

commit;
