-- =====================================================================
-- AIVAULT 電話秘書 — LINE 使用者信箱記憶 + 來電建檔 line_user_id SQL 草案
-- DRAFT ONLY — DO NOT AUTO-EXECUTE WITHOUT FOUNDER APPROVAL
-- 本檔僅供審閱，尚未在任何資料庫執行。
-- 用途：記住 LINE 使用者提供過的聯絡信箱；只有使用者明確要求回信時，
--       才在 aivault_phone_secretary_intake 建立待暗星回信的資料列。
-- 目標：PostgreSQL 17 / Supabase。資料列以 owner_user_id 隔離，啟用 RLS，
--       匿名（anon）使用者沒有任何存取權。
-- 樣式沿用 001_phone_secretary_intake_draft.sql。
-- paid_fallback: false
-- =====================================================================

-- ===================== UP =====================
begin;

create table if not exists public.aivault_line_user_email_memory (
  owner_user_id uuid not null references auth.users (id) on delete cascade,
  line_user_id text not null,
  caller_email text not null,
  caller_name text not null default '',
  caller_phone text not null default '',
  updated_at timestamptz not null default now(),
  primary key (owner_user_id, line_user_id),
  constraint aivault_line_email_memory_email_len check (char_length(caller_email) <= 254),
  constraint aivault_line_email_memory_line_user_len check (char_length(line_user_id) <= 80)
);

alter table public.aivault_line_user_email_memory enable row level security;

-- 只允許登入者存取自己的資料列；不建立任何 anon / public 政策。
revoke all on table public.aivault_line_user_email_memory from anon;
grant select, insert, update, delete on public.aivault_line_user_email_memory to authenticated;

drop policy if exists "line_email_memory_select_own" on public.aivault_line_user_email_memory;
create policy "line_email_memory_select_own"
  on public.aivault_line_user_email_memory
  for select
  to authenticated
  using ((select auth.uid()) = owner_user_id);

drop policy if exists "line_email_memory_insert_own" on public.aivault_line_user_email_memory;
create policy "line_email_memory_insert_own"
  on public.aivault_line_user_email_memory
  for insert
  to authenticated
  with check ((select auth.uid()) = owner_user_id);

drop policy if exists "line_email_memory_update_own" on public.aivault_line_user_email_memory;
create policy "line_email_memory_update_own"
  on public.aivault_line_user_email_memory
  for update
  to authenticated
  using ((select auth.uid()) = owner_user_id)
  with check ((select auth.uid()) = owner_user_id);

drop policy if exists "line_email_memory_delete_own" on public.aivault_line_user_email_memory;
create policy "line_email_memory_delete_own"
  on public.aivault_line_user_email_memory
  for delete
  to authenticated
  using ((select auth.uid()) = owner_user_id);

-- 來電建檔加上 LINE 使用者 ID（非 LINE 來源維持空字串）
alter table public.aivault_phone_secretary_intake
  add column if not exists line_user_id text not null default '';

create index if not exists idx_phone_sec_intake_owner_line_user
  on public.aivault_phone_secretary_intake (owner_user_id, line_user_id);

-- 寫入路徑：LINE webhook 與 POST /intake 由後端以 service_role（只存在後端環境變數）寫入。
-- service_role 會繞過 RLS，因此後端必須固定寫入開創者的 owner_user_id。

commit;

-- ===================== DOWN / REVERT =====================
-- 回復方式：取消下列每一行開頭的「-- 」後，經開創者核准再手動執行。
-- 注意：回復會刪除 LINE 信箱記憶資料表，以及來電建檔的 line_user_id 欄位資料。
-- begin;
-- drop index if exists public.idx_phone_sec_intake_owner_line_user;
-- alter table public.aivault_phone_secretary_intake
--   drop column if exists line_user_id;
-- drop policy if exists "line_email_memory_delete_own" on public.aivault_line_user_email_memory;
-- drop policy if exists "line_email_memory_update_own" on public.aivault_line_user_email_memory;
-- drop policy if exists "line_email_memory_insert_own" on public.aivault_line_user_email_memory;
-- drop policy if exists "line_email_memory_select_own" on public.aivault_line_user_email_memory;
-- drop table if exists public.aivault_line_user_email_memory;
-- commit;
