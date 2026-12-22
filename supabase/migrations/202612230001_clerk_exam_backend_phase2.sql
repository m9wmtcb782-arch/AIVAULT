-- 20261223_clerk_exam_backend_phase2.sql
-- AIVAULT 第一基地：司法書記官題庫後端
-- 僅建立結構；不匯入未核驗題目、不建立公開 Storage、不變更既有角色。
-- 所有題庫寫入由可信任的伺服器端服務執行；瀏覽器不得直接寫入答案表。

create table if not exists public.clerk_exam_sources (
  id uuid primary key default gen_random_uuid(),
  exam_year integer not null check (exam_year between 2000 and 2100),
  roc_year integer not null check (roc_year between 89 and 189),
  grade integer not null check (grade in (3,4)),
  exam_type text,
  subject_code text not null,
  subject_name text not null,
  document_type text not null check (document_type in ('question','answer','corrected_answer','notice')),
  storage_bucket text,
  storage_path text,
  official_source_url text not null,
  file_name text not null,
  file_sha256 text check (file_sha256 is null or file_sha256 ~ '^[0-9a-f]{64}$'),
  file_size_bytes bigint check (file_size_bytes is null or file_size_bytes >= 0),
  published_at timestamptz,
  downloaded_at timestamptz,
  verified_at timestamptz,
  verification_status text not null default 'NOT_VERIFIED'
    check (verification_status in ('NOT_VERIFIED','VERIFIED','CORRECTED','REJECTED')),
  version_label text,
  metadata jsonb not null default '{}'::jsonb check (jsonb_typeof(metadata)='object'),
  created_at timestamptz not null default now()
);
create unique index if not exists clerk_exam_sources_hash_uq
  on public.clerk_exam_sources(file_sha256) where file_sha256 is not null;
create index if not exists clerk_exam_sources_scope_idx
  on public.clerk_exam_sources(roc_year,grade,subject_code,document_type);

create table if not exists public.clerk_exam_questions (
  id uuid primary key default gen_random_uuid(),
  source_id uuid references public.clerk_exam_sources(id) on delete restrict,
  exam_year integer not null check (exam_year between 2000 and 2100),
  roc_year integer not null check (roc_year between 89 and 189),
  grade integer not null check (grade in (3,4)),
  subject_code text not null,
  subject_name text not null,
  question_number text not null,
  question_type text not null check (question_type in ('single_choice','multiple_choice','essay','short_answer')),
  question_text text not null,
  question_image_path text,
  points numeric check (points is null or points >= 0),
  page_number integer check (page_number is null or page_number > 0),
  is_official boolean not null default true,
  verification_status text not null default 'NOT_VERIFIED'
    check (verification_status in ('NOT_VERIFIED','VERIFIED','NEEDS_REVIEW','REJECTED')),
  content_sha256 text check (content_sha256 is null or content_sha256 ~ '^[0-9a-f]{64}$'),
  metadata jsonb not null default '{}'::jsonb check (jsonb_typeof(metadata)='object'),
  created_at timestamptz not null default now(),
  unique(source_id,question_number)
);
create index if not exists clerk_exam_questions_scope_idx
  on public.clerk_exam_questions(roc_year,grade,subject_code,verification_status);

create table if not exists public.clerk_exam_choices (
  id uuid primary key default gen_random_uuid(),
  question_id uuid not null references public.clerk_exam_questions(id) on delete cascade,
  option_label text not null,
  option_text text not null,
  sort_order integer not null check (sort_order > 0),
  unique(question_id,option_label),
  unique(question_id,sort_order)
);
create index if not exists clerk_exam_choices_question_idx on public.clerk_exam_choices(question_id);

create table if not exists public.clerk_exam_answer_keys (
  id uuid primary key default gen_random_uuid(),
  question_id uuid not null references public.clerk_exam_questions(id) on delete cascade,
  answer_source_id uuid references public.clerk_exam_sources(id) on delete restrict,
  answer_text text not null,
  answer_version integer not null default 1 check (answer_version > 0),
  is_corrected boolean not null default false,
  verification_status text not null default 'NOT_VERIFIED'
    check (verification_status in ('NOT_VERIFIED','VERIFIED','CORRECTED','REJECTED')),
  verified_at timestamptz,
  metadata jsonb not null default '{}'::jsonb check (jsonb_typeof(metadata)='object'),
  created_at timestamptz not null default now(),
  unique(question_id,answer_version)
);

create table if not exists public.clerk_exam_explanations (
  id uuid primary key default gen_random_uuid(),
  question_id uuid not null references public.clerk_exam_questions(id) on delete cascade,
  explanation_text text not null,
  legal_basis text,
  legal_version_date date,
  source_reference text,
  verification_status text not null default 'NOT_VERIFIED'
    check (verification_status in ('NOT_VERIFIED','VERIFIED','NEEDS_REVIEW','REJECTED')),
  created_at timestamptz not null default now()
);

create table if not exists public.clerk_exam_attempts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  exam_year integer,
  roc_year integer,
  grade integer not null check (grade in (3,4)),
  subject_code text,
  mode text not null check (mode in ('practice','exam','essay','voice')),
  status text not null default 'in_progress'
    check (status in ('in_progress','submitted','graded','abandoned')),
  question_count integer not null default 0 check (question_count >= 0),
  correct_count integer check (correct_count is null or correct_count >= 0),
  score numeric check (score is null or (score >= 0 and score <= 100)),
  started_at timestamptz not null default now(),
  submitted_at timestamptz,
  graded_at timestamptz,
  metadata jsonb not null default '{}'::jsonb check (jsonb_typeof(metadata)='object')
);
create index if not exists clerk_exam_attempts_user_idx on public.clerk_exam_attempts(user_id,started_at desc);

create table if not exists public.clerk_exam_attempt_answers (
  id uuid primary key default gen_random_uuid(),
  attempt_id uuid not null references public.clerk_exam_attempts(id) on delete cascade,
  question_id uuid not null references public.clerk_exam_questions(id) on delete restrict,
  selected_option_labels text[] not null default '{}',
  written_answer text,
  voice_transcript text,
  is_correct boolean,
  awarded_points numeric,
  feedback text,
  answered_at timestamptz not null default now(),
  unique(attempt_id,question_id)
);
create index if not exists clerk_exam_attempt_answers_attempt_idx on public.clerk_exam_attempt_answers(attempt_id);

alter table public.clerk_exam_sources enable row level security;
alter table public.clerk_exam_questions enable row level security;
alter table public.clerk_exam_choices enable row level security;
alter table public.clerk_exam_answer_keys enable row level security;
alter table public.clerk_exam_explanations enable row level security;
alter table public.clerk_exam_attempts enable row level security;
alter table public.clerk_exam_attempt_answers enable row level security;

drop policy if exists clerk_sources_read_verified on public.clerk_exam_sources;
create policy clerk_sources_read_verified on public.clerk_exam_sources
 for select to authenticated using (verification_status in ('VERIFIED','CORRECTED'));

drop policy if exists clerk_questions_read_verified on public.clerk_exam_questions;
create policy clerk_questions_read_verified on public.clerk_exam_questions
 for select to authenticated using (verification_status='VERIFIED' and is_official=true);

drop policy if exists clerk_choices_read_verified on public.clerk_exam_choices;
create policy clerk_choices_read_verified on public.clerk_exam_choices
 for select to authenticated using (
   exists(select 1 from public.clerk_exam_questions q
     where q.id=clerk_exam_choices.question_id
       and q.verification_status='VERIFIED' and q.is_official=true)
 );

drop policy if exists clerk_answer_keys_no_student_read on public.clerk_exam_answer_keys;
create policy clerk_answer_keys_no_student_read on public.clerk_exam_answer_keys
 for select to authenticated using (false);

drop policy if exists clerk_explanations_read_verified on public.clerk_exam_explanations;
create policy clerk_explanations_read_verified on public.clerk_exam_explanations
 for select to authenticated using (verification_status='VERIFIED');

drop policy if exists clerk_attempts_select_own on public.clerk_exam_attempts;
create policy clerk_attempts_select_own on public.clerk_exam_attempts
 for select to authenticated using (user_id=auth.uid());
drop policy if exists clerk_attempts_insert_own on public.clerk_exam_attempts;
create policy clerk_attempts_insert_own on public.clerk_exam_attempts
 for insert to authenticated with check (user_id=auth.uid());
drop policy if exists clerk_attempts_update_own on public.clerk_exam_attempts;
create policy clerk_attempts_update_own on public.clerk_exam_attempts
 for update to authenticated using (user_id=auth.uid()) with check (user_id=auth.uid());

drop policy if exists clerk_attempt_answers_select_own on public.clerk_exam_attempt_answers;
create policy clerk_attempt_answers_select_own on public.clerk_exam_attempt_answers
 for select to authenticated using (
   exists(select 1 from public.clerk_exam_attempts a
     where a.id=clerk_exam_attempt_answers.attempt_id and a.user_id=auth.uid())
 );
drop policy if exists clerk_attempt_answers_insert_own on public.clerk_exam_attempt_answers;
create policy clerk_attempt_answers_insert_own on public.clerk_exam_attempt_answers
 for insert to authenticated with check (
   exists(select 1 from public.clerk_exam_attempts a
     where a.id=clerk_exam_attempt_answers.attempt_id and a.user_id=auth.uid() and a.status='in_progress')
 );
drop policy if exists clerk_attempt_answers_update_own on public.clerk_exam_attempt_answers;
create policy clerk_attempt_answers_update_own on public.clerk_exam_attempt_answers
 for update to authenticated using (
   exists(select 1 from public.clerk_exam_attempts a
     where a.id=clerk_exam_attempt_answers.attempt_id and a.user_id=auth.uid() and a.status='in_progress')
 ) with check (
   exists(select 1 from public.clerk_exam_attempts a
     where a.id=clerk_exam_attempt_answers.attempt_id and a.user_id=auth.uid() and a.status='in_progress')
 );

comment on table public.clerk_exam_sources is '考選部官方試題、標準答案及更正答案來源與雜湊；未核驗資料不對學生公開。';
comment on table public.clerk_exam_answer_keys is '標準答案版本；學生不得直接讀取，須由可信任後端批改。';
comment on table public.clerk_exam_attempts is '登入使用者個人模考紀錄，僅本人可讀寫。';


-- Column-level grants: clients cannot forge grading results or alter submission state.
revoke all on public.clerk_exam_sources, public.clerk_exam_questions,
  public.clerk_exam_choices, public.clerk_exam_answer_keys,
  public.clerk_exam_explanations, public.clerk_exam_attempts,
  public.clerk_exam_attempt_answers from anon, authenticated;

grant select on public.clerk_exam_sources, public.clerk_exam_questions,
  public.clerk_exam_choices, public.clerk_exam_explanations,
  public.clerk_exam_attempts, public.clerk_exam_attempt_answers to authenticated;

grant insert (user_id, exam_year, roc_year, grade, subject_code, mode, metadata)
  on public.clerk_exam_attempts to authenticated;
grant insert (attempt_id, question_id, selected_option_labels, written_answer, voice_transcript)
  on public.clerk_exam_attempt_answers to authenticated;

grant all on public.clerk_exam_sources, public.clerk_exam_questions,
  public.clerk_exam_choices, public.clerk_exam_answer_keys,
  public.clerk_exam_explanations, public.clerk_exam_attempts,
  public.clerk_exam_attempt_answers to service_role;

-- Grading, answer-key access, attempt submission and score updates are server-only.
