-- clerk_exam_personal_records_migration.sql
-- 司法書記官模擬考中心：個人作答紀錄與弱點分析
-- 僅供 feature/clerk-exam-center-phase1 分支使用
-- 本階段不直接套用至正式 Supabase

-- 個人練習場次
CREATE TABLE IF NOT EXISTS public.clerk_exam_sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID REFERENCES auth.users(id) ON DELETE CASCADE,
  grade INTEGER NOT NULL CHECK (grade IN (3, 4)),
  subject_name TEXT NOT NULL,
  mode TEXT NOT NULL CHECK (mode IN ('practice', 'exam', 'voice', 'essay')),
  started_at TIMESTAMPTZ DEFAULT now(),
  finished_at TIMESTAMPTZ,
  total_questions INTEGER DEFAULT 0,
  correct_count INTEGER DEFAULT 0,
  created_at TIMESTAMPTZ DEFAULT now()
);

-- 個人單題作答紀錄
CREATE TABLE IF NOT EXISTS public.clerk_exam_attempts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id UUID REFERENCES public.clerk_exam_sessions(id) ON DELETE CASCADE,
  user_id UUID REFERENCES auth.users(id) ON DELETE CASCADE,
  question_id UUID REFERENCES public.clerk_exam_questions(id),
  user_answer TEXT,
  is_correct BOOLEAN,
  time_spent_seconds INTEGER,
  speech_transcript TEXT,
  ai_analysis TEXT,
  verification_status TEXT DEFAULT 'PENDING' CHECK (verification_status IN ('PENDING', 'VERIFIED', 'NEEDS_REVIEW')),
  created_at TIMESTAMPTZ DEFAULT now()
);

-- 個人法律弱點標籤
CREATE TABLE IF NOT EXISTS public.clerk_exam_weaknesses (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID REFERENCES auth.users(id) ON DELETE CASCADE,
  subject_name TEXT NOT NULL,
  concept_tag TEXT NOT NULL,
  error_count INTEGER DEFAULT 1,
  last_occurred_at TIMESTAMPTZ DEFAULT now(),
  notes TEXT,
  created_at TIMESTAMPTZ DEFAULT now(),
  UNIQUE (user_id, subject_name, concept_tag)
);

-- RLS
ALTER TABLE public.clerk_exam_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.clerk_exam_attempts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.clerk_exam_weaknesses ENABLE ROW LEVEL SECURITY;

-- 僅本人可讀寫自己的紀錄
CREATE POLICY "clerk_sessions_own" ON public.clerk_exam_sessions
  FOR ALL TO authenticated
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

CREATE POLICY "clerk_attempts_own" ON public.clerk_exam_attempts
  FOR ALL TO authenticated
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

CREATE POLICY "clerk_weaknesses_own" ON public.clerk_exam_weaknesses
  FOR ALL TO authenticated
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

-- Indexes
CREATE INDEX IF NOT EXISTS idx_clerk_sessions_user ON public.clerk_exam_sessions (user_id, started_at DESC);
CREATE INDEX IF NOT EXISTS idx_clerk_attempts_user ON public.clerk_exam_attempts (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_clerk_weaknesses_user ON public.clerk_exam_weaknesses (user_id, subject_name);

COMMENT ON TABLE public.clerk_exam_sessions IS '個人練習場次，僅本人可存取。';
COMMENT ON TABLE public.clerk_exam_attempts IS '個人單題作答紀錄，含語音轉錄與 AI 分析（AI 分析不得冒充官方答案）。';
COMMENT ON TABLE public.clerk_exam_weaknesses IS '個人法律弱點累積，僅本人可讀寫。';