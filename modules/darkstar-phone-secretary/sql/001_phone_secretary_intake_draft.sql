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
    check (email_reply_status in ('pending_darkstar', 'draft_ready', 'sent_confirmed', 'not_requested')),
  darkstar_draft_subject text not null default '',
  darkstar_draft_body text not null default '',
  is_demo boolean not null default false,
  taipei_timestamp text not null default '',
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

commit;

-- ===================== DOWN / REVERT =====================
-- 回復方式：取消下列每一行開頭的「-- 」後，經開創者核准再手動執行。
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
