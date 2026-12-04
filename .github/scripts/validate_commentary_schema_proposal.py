#!/usr/bin/env python3
"""Static safety guard for the proposal-only commentary SQL. Not a PostgreSQL parser."""
from pathlib import Path
import re
import sys

path = Path("supabase/proposals/commentary_schema_v1.sql")
sql = path.read_text(encoding="utf-8")
lower = sql.lower()
approval_sql = lower[lower.index("create table if not exists public.commentary_approvals"):lower.index("create table if not exists public.commentary_approval_events")]
checks = {
    "explicit proposal-only warning": "proposal only" in lower and "do not apply" in lower,
    "transaction ends in rollback": lower.rstrip().endswith("rollback;\n-- the final rollback is intentional: this document is a review artifact, not an executable migration."),
    "all expected tables exist": all(f"create table if not exists public.{name}" in lower for name in (
        "commentary_cases", "commentary_sources", "commentary_claims", "commentary_evidence",
        "commentary_role_runs", "commentary_drafts", "commentary_draft_versions",
        "commentary_approvals", "commentary_approval_events",
        "commentary_publication_authorizations", "commentary_publication_attempts",
        "commentary_audit_events",
    )),
    "RLS enabled": "enable row level security" in lower,
    "owner-only read policy": "owner_id = (select auth.uid())" in lower,
    "client privileges revoked": "revoke all on table public.%i from anon, authenticated" in lower,
    "authenticated receives select only": "grant select on table public.%i to authenticated" in lower,
    "cross-owner publication references": "foreign key (authorization_id, case_id, owner_id)" in lower and "foreign key (draft_version_id, case_id, owner_id)" in lower,
    "approval is bound to exact version and digest": "foreign key (draft_version_id, draft_id, case_id, owner_id, version, content_sha256)" in approval_sql,
    "draft version has composite ownership key": "unique (id, case_id, owner_id)" in lower[lower.index("create table if not exists public.commentary_draft_versions"):lower.index("create table if not exists public.commentary_approvals")],
    "approval has composite ownership key": "unique (id, case_id, owner_id)" in approval_sql,
    "approval revocation is event-based": "commentary_approval_events_append_only" in lower,
    "append-only history triggers": all(f"{name}_append_only" in lower for name in (
        "commentary_draft_versions", "commentary_approvals",
        "commentary_approval_events", "commentary_publication_attempts", "commentary_audit_events",
    )),
    "trigger function has complete dollar quote": "end;\n$$;\n\nrevoke all on function public.commentary_reject_mutation()" in lower,\n    "trigger helper execute revoked from client roles": "revoke all on function public.commentary_reject_mutation() from public, anon, authenticated" in lower,
    "no SECURITY DEFINER": "security definer" not in lower,
    "no trailing comma before table close": re.search(r",\s*\);", sql) is None,
    "no shared schema comment mutation": "comment on schema public" not in lower,
}
for label, ok in checks.items():
    print(f'{"PASS" if ok else "FAIL"}: {label}')
if not all(checks.values()):
    sys.exit(1)
print(f"PASS: {len(checks)} static proposal checks")
