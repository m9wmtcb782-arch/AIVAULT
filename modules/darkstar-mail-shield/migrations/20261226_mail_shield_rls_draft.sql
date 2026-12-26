-- DRAFT ONLY. Do not apply to live Supabase.
-- Mail Shield multi-user isolation. Stores encrypted app-password envelope only.

create table if not exists public.mail_shield_accounts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  provider text not null check (provider in ('gmail', 'outlook', 'hotmail', 'custom')),
  email_address text not null,
  imap_host text not null,
  imap_port integer not null default 993 check (imap_port between 1 and 65535),
  encrypted_app_password_ciphertext text not null,
  encrypted_app_password_iv text not null,
  encrypted_app_password_auth_tag text not null,
  encryption_key_version integer not null default 1,
  status text not null default 'active' check (status in ('active', 'paused', 'revoked')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, email_address)
);

create table if not exists public.mail_shield_scan_logs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  account_id uuid not null references public.mail_shield_accounts(id) on delete cascade,
  message_id_hash text not null,
  sender_domain text not null,
  category text not null check (category in ('scam', 'bank', 'school', 'ads', 'general')),
  risk_score integer not null check (risk_score between 0 and 100),
  reason_tags text[] not null default '{}',
  recommended_action text not null check (recommended_action in ('keep', 'quarantine', 'trash_pending_confirm')),
  user_action text not null default 'none' check (user_action in ('none', 'kept', 'moved_to_trash', 'reported_scam')),
  paid_fallback boolean not null default false check (paid_fallback = false),
  scanned_at timestamptz not null default now()
);

create table if not exists public.mail_shield_scam_signals (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  sender_domain text not null,
  reply_to_domain text,
  rule_flags text[] not null default '{}',
  attachment_extensions text[] not null default '{}',
  shortener_domains text[] not null default '{}',
  risk_score integer not null check (risk_score between 0 and 100),
  reported_at timestamptz not null default now()
);

create index if not exists mail_shield_accounts_user_id_idx on public.mail_shield_accounts (user_id);
create index if not exists mail_shield_scan_logs_user_id_idx on public.mail_shield_scan_logs (user_id);
create index if not exists mail_shield_scan_logs_account_id_idx on public.mail_shield_scan_logs (account_id);
create index if not exists mail_shield_scam_signals_user_id_idx on public.mail_shield_scam_signals (user_id);

alter table public.mail_shield_accounts enable row level security;
alter table public.mail_shield_accounts force row level security;
alter table public.mail_shield_scan_logs enable row level security;
alter table public.mail_shield_scan_logs force row level security;
alter table public.mail_shield_scam_signals enable row level security;
alter table public.mail_shield_scam_signals force row level security;

create policy mail_shield_accounts_select on public.mail_shield_accounts
  for select using (auth.uid() = user_id);
create policy mail_shield_accounts_insert on public.mail_shield_accounts
  for insert with check (auth.uid() = user_id);
create policy mail_shield_accounts_update on public.mail_shield_accounts
  for update using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy mail_shield_accounts_delete on public.mail_shield_accounts
  for delete using (auth.uid() = user_id);

create policy mail_shield_scan_logs_select on public.mail_shield_scan_logs
  for select using (auth.uid() = user_id);
create policy mail_shield_scan_logs_insert on public.mail_shield_scan_logs
  for insert with check (auth.uid() = user_id);
create policy mail_shield_scan_logs_update on public.mail_shield_scan_logs
  for update using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy mail_shield_scan_logs_delete on public.mail_shield_scan_logs
  for delete using (auth.uid() = user_id);

create policy mail_shield_scam_signals_select on public.mail_shield_scam_signals
  for select using (auth.uid() = user_id);
create policy mail_shield_scam_signals_insert on public.mail_shield_scam_signals
  for insert with check (auth.uid() = user_id);
create policy mail_shield_scam_signals_update on public.mail_shield_scam_signals
  for update using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy mail_shield_scam_signals_delete on public.mail_shield_scam_signals
  for delete using (auth.uid() = user_id);
