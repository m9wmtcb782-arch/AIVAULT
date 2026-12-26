-- DRAFT ONLY. Revert for mail shield draft tables. Do not apply to live Supabase.

drop policy if exists mail_shield_scam_signals_delete on public.mail_shield_scam_signals;
drop policy if exists mail_shield_scam_signals_update on public.mail_shield_scam_signals;
drop policy if exists mail_shield_scam_signals_insert on public.mail_shield_scam_signals;
drop policy if exists mail_shield_scam_signals_select on public.mail_shield_scam_signals;

drop policy if exists mail_shield_scan_logs_delete on public.mail_shield_scan_logs;
drop policy if exists mail_shield_scan_logs_update on public.mail_shield_scan_logs;
drop policy if exists mail_shield_scan_logs_insert on public.mail_shield_scan_logs;
drop policy if exists mail_shield_scan_logs_select on public.mail_shield_scan_logs;

drop policy if exists mail_shield_accounts_delete on public.mail_shield_accounts;
drop policy if exists mail_shield_accounts_update on public.mail_shield_accounts;
drop policy if exists mail_shield_accounts_insert on public.mail_shield_accounts;
drop policy if exists mail_shield_accounts_select on public.mail_shield_accounts;

drop index if exists public.mail_shield_scam_signals_user_id_idx;
drop index if exists public.mail_shield_scan_logs_account_id_idx;
drop index if exists public.mail_shield_scan_logs_user_id_idx;
drop index if exists public.mail_shield_accounts_user_id_idx;

drop table if exists public.mail_shield_scam_signals;
drop table if exists public.mail_shield_scan_logs;
drop table if exists public.mail_shield_accounts;
