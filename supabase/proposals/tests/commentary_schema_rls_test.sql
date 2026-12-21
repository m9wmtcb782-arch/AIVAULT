-- Isolated PostgreSQL integration tests for the proposal-only commentary schema.
-- Run ONLY in the disposable CI PostgreSQL service; never against production.
begin;

insert into auth.users (id) values
 ('00000000-0000-4000-8000-000000000001'),
 ('00000000-0000-4000-8000-000000000002');

insert into public.commentary_cases
 (id, owner_id, idempotency_key, mode, topic, title)
values
 ('00000000-0000-4000-8000-000000000101','00000000-0000-4000-8000-000000000001','test-a','user_directed','法律與司法','Owner A case'),
 ('00000000-0000-4000-8000-000000000102','00000000-0000-4000-8000-000000000002','test-b','autonomous','教育政策','Owner B case');

insert into public.commentary_sources (id,case_id,owner_id,source_url)
values
 ('00000000-0000-4000-8000-000000000201','00000000-0000-4000-8000-000000000101','00000000-0000-4000-8000-000000000001','https://example.org/a'),
 ('00000000-0000-4000-8000-000000000202','00000000-0000-4000-8000-000000000102','00000000-0000-4000-8000-000000000002','https://example.org/b');

insert into public.commentary_claims (id,case_id,owner_id,claim_text,claim_kind)
values
 ('00000000-0000-4000-8000-000000000301','00000000-0000-4000-8000-000000000101','00000000-0000-4000-8000-000000000001','Claim A','FACTUAL'),
 ('00000000-0000-4000-8000-000000000302','00000000-0000-4000-8000-000000000102','00000000-0000-4000-8000-000000000002','Claim B','FACTUAL');

insert into public.commentary_evidence (case_id,owner_id,claim_id,source_id,relation)
values
 ('00000000-0000-4000-8000-000000000101','00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000301','00000000-0000-4000-8000-000000000201','SUPPORTS'),
 ('00000000-0000-4000-8000-000000000102','00000000-0000-4000-8000-000000000002','00000000-0000-4000-8000-000000000302','00000000-0000-4000-8000-000000000202','SUPPORTS');

insert into public.commentary_role_runs (case_id,owner_id,role_key)
values
 ('00000000-0000-4000-8000-000000000101','00000000-0000-4000-8000-000000000001','FACT_CHECK'),
 ('00000000-0000-4000-8000-000000000102','00000000-0000-4000-8000-000000000002','FACT_CHECK');

insert into public.commentary_drafts (id,case_id,owner_id,current_version)
values
 ('00000000-0000-4000-8000-000000000401','00000000-0000-4000-8000-000000000101','00000000-0000-4000-8000-000000000001',1),
 ('00000000-0000-4000-8000-000000000402','00000000-0000-4000-8000-000000000102','00000000-0000-4000-8000-000000000002',1);

insert into public.commentary_draft_versions
 (id,draft_id,case_id,owner_id,version,content_sha256,content,created_by)
values
 ('00000000-0000-4000-8000-000000000501','00000000-0000-4000-8000-000000000401','00000000-0000-4000-8000-000000000101','00000000-0000-4000-8000-000000000001',1,repeat('a',64),'{"text":"A"}','00000000-0000-4000-8000-000000000001'),
 ('00000000-0000-4000-8000-000000000502','00000000-0000-4000-8000-000000000402','00000000-0000-4000-8000-000000000102','00000000-0000-4000-8000-000000000002',1,repeat('b',64),'{"text":"B"}','00000000-0000-4000-8000-000000000002');

insert into public.commentary_approvals
 (id,draft_id,draft_version_id,case_id,owner_id,version,content_sha256,approver_id)
values
 ('00000000-0000-4000-8000-000000000601','00000000-0000-4000-8000-000000000401','00000000-0000-4000-8000-000000000501','00000000-0000-4000-8000-000000000101','00000000-0000-4000-8000-000000000001',1,repeat('a',64),'00000000-0000-4000-8000-000000000001'),
 ('00000000-0000-4000-8000-000000000602','00000000-0000-4000-8000-000000000402','00000000-0000-4000-8000-000000000502','00000000-0000-4000-8000-000000000102','00000000-0000-4000-8000-000000000002',1,repeat('b',64),'00000000-0000-4000-8000-000000000002');

insert into public.commentary_approval_events (approval_id,case_id,owner_id,event_type)
values
 ('00000000-0000-4000-8000-000000000601','00000000-0000-4000-8000-000000000101','00000000-0000-4000-8000-000000000001','REVOKED'),
 ('00000000-0000-4000-8000-000000000602','00000000-0000-4000-8000-000000000102','00000000-0000-4000-8000-000000000002','REVOKED');

insert into public.commentary_publication_authorizations
 (id,case_id,owner_id,platform,external_account_ref,authorization_status)
values
 ('00000000-0000-4000-8000-000000000701','00000000-0000-4000-8000-000000000101','00000000-0000-4000-8000-000000000001','test-platform','acct-a','ACTIVE'),
 ('00000000-0000-4000-8000-000000000702','00000000-0000-4000-8000-000000000102','00000000-0000-4000-8000-000000000002','test-platform','acct-b','ACTIVE');

insert into public.commentary_publication_attempts
 (case_id,owner_id,draft_version_id,authorization_id,platform,target_ref,attempt_status)
values
 ('00000000-0000-4000-8000-000000000101','00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000501','00000000-0000-4000-8000-000000000701','test-platform','target-a','BLOCKED'),
 ('00000000-0000-4000-8000-000000000102','00000000-0000-4000-8000-000000000002','00000000-0000-4000-8000-000000000502','00000000-0000-4000-8000-000000000702','test-platform','target-b','BLOCKED');

insert into public.commentary_audit_events (case_id,owner_id,event_type)
values
 ('00000000-0000-4000-8000-000000000101','00000000-0000-4000-8000-000000000001','TEST_A'),
 ('00000000-0000-4000-8000-000000000102','00000000-0000-4000-8000-000000000002','TEST_B');

-- Owner A can see A's rows only, across all twelve tables.
set local role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000001',true);
do $$
declare t text; n bigint;
begin
  foreach t in array array[
    'commentary_cases','commentary_sources','commentary_claims','commentary_evidence',
    'commentary_role_runs','commentary_drafts','commentary_draft_versions','commentary_approvals',
    'commentary_approval_events','commentary_publication_authorizations','commentary_publication_attempts','commentary_audit_events'
  ] loop
    execute format('select count(*) from public.%I', t) into n;
    if n <> 1 then raise exception 'RLS isolation failed for %, expected 1 row, got %', t, n; end if;
    if has_table_privilege(current_user, format('public.%I',t), 'INSERT')
       or has_table_privilege(current_user, format('public.%I',t), 'UPDATE')
       or has_table_privilege(current_user, format('public.%I',t), 'DELETE') then
      raise exception 'authenticated has direct write privilege on %', t;
    end if;
  end loop;
end $$;
reset role;

-- anon must not have table read/write privileges.
do $$
declare t text;
begin
  foreach t in array array[
    'commentary_cases','commentary_sources','commentary_claims','commentary_evidence',
    'commentary_role_runs','commentary_drafts','commentary_draft_versions','commentary_approvals',
    'commentary_approval_events','commentary_publication_authorizations','commentary_publication_attempts','commentary_audit_events'
  ] loop
    if has_table_privilege('anon', format('public.%I',t), 'SELECT')
       or has_table_privilege('anon', format('public.%I',t), 'INSERT')
       or has_table_privilege('anon', format('public.%I',t), 'UPDATE')
       or has_table_privilege('anon', format('public.%I',t), 'DELETE') then
      raise exception 'anon has unexpected table privilege on %', t;
    end if;
  end loop;
end $$;

-- Cross-case/cross-owner publication linkage must fail its composite foreign keys.
do $$
begin
  begin
    insert into public.commentary_publication_attempts
      (case_id,owner_id,draft_version_id,authorization_id,platform,target_ref,attempt_status)
    values
      ('00000000-0000-4000-8000-000000000101','00000000-0000-4000-8000-000000000001',
       '00000000-0000-4000-8000-000000000501','00000000-0000-4000-8000-000000000702',
       'test-platform','cross-owner','BLOCKED');
    raise exception 'cross-owner authorization reference unexpectedly succeeded';
  exception when foreign_key_violation then
    null;
  end;
end $$;

-- Append-only history must reject UPDATE and DELETE even when run by the table owner.
do $$
declare blocked boolean;
begin
  blocked := false;
  begin update public.commentary_draft_versions set content = '{"tampered":true}' where id='00000000-0000-4000-8000-000000000501';
  exception when others then if sqlerrm like 'append-only commentary record:%' then blocked := true; else raise; end if;
  end;
  if not blocked then raise exception 'draft version UPDATE was not blocked'; end if;

  blocked := false;
  begin delete from public.commentary_audit_events where event_type='TEST_A';
  exception when others then if sqlerrm like 'append-only commentary record:%' then blocked := true; else raise; end if;
  end;
  if not blocked then raise exception 'audit event DELETE was not blocked'; end if;
end $$;

rollback;
