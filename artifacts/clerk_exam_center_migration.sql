-- clerk_exam_center_migration.sql
-- 司法書記官模擬考中心：考題資料表與 RLS
-- 僅供 feature/clerk-exam-center-phase1 分支使用
-- 本階段不直接套用至正式 Supabase

-- 1. clerk_exam_sources
CREATE TABLE IF NOT EXISTS public.clerk_exam_sources (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  exam_year INTEGER NOT NULL,
  roc_year INTEGER NOT NULL,
  grade INTEGER NOT NULL CHECK (grade IN (3, 4)),
  exam_type TEXT,
  subject_code TEXT NOT NULL,
  subject_name TEXT NOT NULL,
  document_type TEXT NOT NULL CHECK (document_type IN ('question', 'answer', 'corrected_answer')),
  storage_bucket TEXT DEFAULT 'clerk-exam-papers',
  storage_path TEXT NOT NULL,
  official_source_url TEXT,
  file_name TEXT,
  file_sha256 TEXT,
  file_size_bytes BIGINT,
  published_at TIMESTAMPTZ,
  downloaded_at TIMESTAMPTZ DEFAULT now(),
  verified_at TIMESTAMPTZ,
  verification_status TEXT DEFAULT 'NOT_VERIFIED' CHECK (verification_status IN ('NOT_VERIFIED', 'VERIFIED', 'CORRECTED')),
  created_at TIMESTAMPTZ DEFAULT now()
);

-- 2. clerk_exam_questions
CREATE TABLE IF NOT EXISTS public.clerk_exam_questions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  source_id UUID REFERENCES public.clerk_exam_sources(id),
  exam_year INTEGER NOT NULL,
  grade INTEGER NOT NULL,
  subject_code TEXT NOT NULL,
  subject_name TEXT NOT NULL,
  question_number TEXT NOT NULL,
  question_type TEXT NOT NULL CHECK (question_type IN ('single_choice', 'multiple_choice', 'essay', 'short_answer')),
  question_text TEXT,
  question_image_path TEXT,
  points NUMERIC,
  page_number INTEGER,
  is_official BOOLEAN DEFAULT true,
  verification_status TEXT DEFAULT 'NOT_VERIFIED' CHECK (verification_status IN ('NOT_VERIFIED', 'VERIFIED', 'NEEDS_REVIEW')),
  created_at TIMESTAMPTZ DEFAULT now()
);

-- 3. clerk_exam_choices
CREATE TABLE IF NOT EXISTS public.clerk_exam_choices (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  question_id UUID REFERENCES public.clerk_exam_questions(id) ON DELETE CASCADE,
  option_label TEXT NOT NULL,
  option_text TEXT,
  sort_order INTEGER
);

-- 4. clerk_exam_answer_keys
CREATE TABLE IF NOT EXISTS public.clerk_exam_answer_keys (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  question_id UUID REFERENCES public.clerk_exam_questions(id) ON DELETE CASCADE,
  answer_text TEXT,
  answer_source_id UUID REFERENCES public.clerk_exam_sources(id),
  answer_version INTEGER DEFAULT 1,
  is_corrected BOOLEAN DEFAULT false,
  verification_status TEXT DEFAULT 'NOT_VERIFIED' CHECK (verification_status IN ('NOT_VERIFIED', 'VERIFIED', 'CORRECTED')),
  verified_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ DEFAULT now()
);

-- 5. clerk_exam_explanations
CREATE TABLE IF NOT EXISTS public.clerk_exam_explanations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  question_id UUID REFERENCES public.clerk_exam_questions(id) ON DELETE CASCADE,
  explanation_text TEXT,
  legal_basis TEXT,
  legal_version_date DATE,
  source_reference TEXT,
  verification_status TEXT DEFAULT 'NOT_VERIFIED' CHECK (verification_status IN ('NOT_VERIFIED', 'VERIFIED', 'NEEDS_REVIEW')),
  created_at TIMESTAMPTZ DEFAULT now()
);

-- RLS
ALTER TABLE public.clerk_exam_sources ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.clerk_exam_questions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.clerk_exam_choices ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.clerk_exam_answer_keys ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.clerk_exam_explanations ENABLE ROW LEVEL SECURITY;

-- Policies (example; adjust roles as needed)
CREATE POLICY "clerk_sources_read_verified" ON public.clerk_exam_sources
  FOR SELECT TO authenticated
  USING (verification_status IN ('VERIFIED', 'CORRECTED'));

CREATE POLICY "clerk_questions_read_verified" ON public.clerk_exam_questions
  FOR SELECT TO authenticated
  USING (verification_status = 'VERIFIED');

CREATE POLICY "clerk_choices_read" ON public.clerk_exam_choices
  FOR SELECT TO authenticated
  USING (true);

CREATE POLICY "clerk_answer_keys_no_student_read" ON public.clerk_exam_answer_keys
  FOR SELECT TO authenticated
  USING (false);

CREATE POLICY "clerk_explanations_read_after" ON public.clerk_exam_explanations
  FOR SELECT TO authenticated
  USING (verification_status = 'VERIFIED');

COMMENT ON TABLE public.clerk_exam_answer_keys IS '標準答案，學生交卷前不得讀取';