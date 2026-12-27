-- =====================================================================
-- AIVAULT 電話秘書 — 結構化來電建檔跨裝置同步 SQL 草案
-- DRAFT ONLY — DO NOT AUTO-EXECUTE WITHOUT FOUNDER APPROVAL
-- 本檔僅供審閱，尚未在任何資料庫執行。
-- 用途：讓電話秘書來電建檔可跨裝置同步，供 darkstar-cloud-runner
--       （帳號 lingyihao7@gmail.com 對應的登入使用者）讀取待回信清單。
-- 目標：PostgreSQL 17 / Supabase。所有資料列以 owner_user_id 隔離，
--       啟用 RLS，匿名（anon）使用者沒有任何存取權。
-- paid_fallback: false
-- =====================================================================

-- ===================== UP =====================
begin;

create table if not exists public.aivault_phone_secretary_intake (
  id uuid primary key default gen_random_uuid(),
  owner_user_id uuid not null references auth.users (id) on delete cascade,
  source_call_id text not null,
  caller_name text not null default '',
  caller_phone text not null default '',
  caller_email text not null default '',
  message text not null default '',
  needs text not null default '',
  issue_to_resolve text not null default '',
  category text not null default 'personal',
  needs_immediate_callback boolean not null default false,
  reply_preference text not null default 'none'
    check (reply_preference in ('email', 'phone', 'line', 'none')),
  email_reply_status text not null default 'not_requested'
    check (email_reply_status in ('pending_darkstar', 'draft_ready', 'sent_confirmed', 'not_requested', 'needs_founder_review')),
  darkstar_draft_subject text not null default '',
  darkstar_draft_body text not null default '',
  is_demo boolean not null default false,
  taipei_timestamp text not null default '',
  -- Phase B：跨裝置雲端同步與暗星（lingyihao7@gmail.com）回信欄位
  source_channel text not null default 'line_web',
  reply_mode text not null default 'email_only'
    check (reply_mode in ('email_only', 'none')),
  darkstar_reply_subject text not null default '',
  darkstar_reply_body text not null default '',
  darkstar_replied_at timestamptz,
  escalation_reason text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint aivault_phone_sec_intake_email_len check (char_length(caller_email) <= 254),
  constraint aivault_phone_sec_intake_message_len check (char_length(message) <= 4000)
);

create index if not exists idx_phone_sec_intake_owner_status
  on public.aivault_phone_secretary_intake (owner_user_id, email_reply_status, created_at desc);

create unique index if not exists idx_phone_sec_intake_source_call
  on public.aivault_phone_secretary_intake (owner_user_id, source_call_id);

alter table public.aivault_phone_secretary_intake enable row level security;

-- 只允許登入者存取自己的資料列；不建立任何 anon / public 政策。
revoke all on public.aivault_phone_secretary_intake from anon;
grant select, insert, update, delete on public.aivault_phone_secretary_intake to authenticated;

drop policy if exists "phone_sec_intake_select_own" on public.aivault_phone_secretary_intake;
create policy "phone_sec_intake_select_own"
  on public.aivault_phone_secretary_intake
  for select
  to authenticated
  using ((select auth.uid()) = owner_user_id);

drop policy if exists "phone_sec_intake_insert_own" on public.aivault_phone_secretary_intake;
create policy "phone_sec_intake_insert_own"
  on public.aivault_phone_secretary_intake
  for insert
  to authenticated
  with check ((select auth.uid()) = owner_user_id);

drop policy if exists "phone_sec_intake_update_own" on public.aivault_phone_secretary_intake;
create policy "phone_sec_intake_update_own"
  on public.aivault_phone_secretary_intake
  for update
  to authenticated
  using ((select auth.uid()) = owner_user_id)
  with check ((select auth.uid()) = owner_user_id);

drop policy if exists "phone_sec_intake_delete_own" on public.aivault_phone_secretary_intake;
create policy "phone_sec_intake_delete_own"
  on public.aivault_phone_secretary_intake
  for delete
  to authenticated
  using ((select auth.uid()) = owner_user_id);

-- updated_at 自動更新
create or replace function public.aivault_phone_sec_intake_touch_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists trg_phone_sec_intake_updated_at on public.aivault_phone_secretary_intake;
create trigger trg_phone_sec_intake_updated_at
  before update on public.aivault_phone_secretary_intake
  for each row execute function public.aivault_phone_sec_intake_touch_updated_at();

-- 若先前已建立舊版資料表（尚未執行過本草案時可忽略），以下補齊新欄位與 CHECK：
alter table public.aivault_phone_secretary_intake
  add column if not exists source_channel text not null default 'line_web',
  add column if not exists reply_mode text not null default 'email_only',
  add column if not exists darkstar_reply_subject text not null default '',
  add column if not exists darkstar_reply_body text not null default '',
  add column if not exists darkstar_replied_at timestamptz,
  add column if not exists escalation_reason text not null default '';

alter table public.aivault_phone_secretary_intake
  drop constraint if exists aivault_phone_secretary_intake_email_reply_status_check;
alter table public.aivault_phone_secretary_intake
  add constraint aivault_phone_secretary_intake_email_reply_status_check
  check (email_reply_status in ('pending_darkstar', 'draft_ready', 'sent_confirmed', 'not_requested', 'needs_founder_review'));

alter table public.aivault_phone_secretary_intake
  drop constraint if exists aivault_phone_secretary_intake_reply_mode_check;
alter table public.aivault_phone_secretary_intake
  add constraint aivault_phone_secretary_intake_reply_mode_check
  check (reply_mode in ('email_only', 'none'));

-- 寫入路徑：匿名來電頁不直接寫資料庫。POST /intake 由後端驗證後，
-- 以 service_role（只存在後端環境變數）寫入；runner 讀取 / 標記也只經後端。
-- service_role 會繞過 RLS，因此後端必須固定寫入開創者的 owner_user_id。

commit;

-- ===================== DOWN / REVERT =====================
-- 回復方式：取消下列每一行開頭的「-- 」後，經開創者核准再手動執行。
-- 若只想回復 Phase B 新增欄位（保留資料表），可改用下方「Phase B 部分回復」。
-- begin;
-- drop trigger if exists trg_phone_sec_intake_updated_at on public.aivault_phone_secretary_intake;
-- drop function if exists public.aivault_phone_sec_intake_touch_updated_at();
-- drop policy if exists "phone_sec_intake_delete_own" on public.aivault_phone_secretary_intake;
-- drop policy if exists "phone_sec_intake_update_own" on public.aivault_phone_secretary_intake;
-- drop policy if exists "phone_sec_intake_insert_own" on public.aivault_phone_secretary_intake;
-- drop policy if exists "phone_sec_intake_select_own" on public.aivault_phone_secretary_intake;
-- drop index if exists public.idx_phone_sec_intake_source_call;
-- drop index if exists public.idx_phone_sec_intake_owner_status;
-- drop table if exists public.aivault_phone_secretary_intake;
-- commit;

-- ---- Phase B 部分回復（只移除本次新增的欄位，保留資料表與既有資料列）----
-- begin;
-- alter table public.aivault_phone_secretary_intake
--   drop constraint if exists aivault_phone_secretary_intake_reply_mode_check;
-- alter table public.aivault_phone_secretary_intake
--   drop constraint if exists aivault_phone_secretary_intake_email_reply_status_check;
-- update public.aivault_phone_secretary_intake
--   set email_reply_status = 'pending_darkstar' where email_reply_status = 'needs_founder_review';
-- alter table public.aivault_phone_secretary_intake
--   add constraint aivault_phone_secretary_intake_email_reply_status_check
--   check (email_reply_status in ('pending_darkstar', 'draft_ready', 'sent_confirmed', 'not_requested'));
-- alter table public.aivault_phone_secretary_intake
--   drop column if exists escalation_reason,
--   drop column if exists darkstar_replied_at,
--   drop column if exists darkstar_reply_body,
--   drop column if exists darkstar_reply_subject,
--   drop column if exists reply_mode,
--   drop column if exists source_channel;
-- commit;
