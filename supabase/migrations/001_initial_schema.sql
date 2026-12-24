-- DryRun Initial Schema (Sprint 1A)
-- Security architecture:
--   1. Row Level Security (RLS) is enabled on all 5 tables.
--   2. Sensitive task fields (test_code, spot_bug_line, spot_correct_option_id,
--      hints_json) are revoked from anon/authenticated roles so direct PostgREST
--      client queries cannot read hidden assertions, answer keys, or unrequested hints.
--   3. The FastAPI service layer uses service_role credentials to project safe
--      public task DTOs, grade submissions deterministically, and release hints
--      sequentially (1 -> 2 -> 3).

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- ---------------------------------------------------------------------------
-- Shared trigger helpers
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
    NEW.updated_at = now();
    RETURN NEW;
END;
$$;

-- ---------------------------------------------------------------------------
-- 1. public.profiles
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.profiles (
    id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
    display_name TEXT CHECK (display_name IS NULL OR char_length(display_name) <= 120),
    college TEXT CHECK (college IS NULL OR char_length(college) <= 160),
    target_stack TEXT NOT NULL DEFAULT 'node-sql'
        CHECK (target_stack IN ('node-sql', 'java-sql')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

DROP TRIGGER IF EXISTS trg_profiles_updated_at ON public.profiles;
CREATE TRIGGER trg_profiles_updated_at
    BEFORE UPDATE ON public.profiles
    FOR EACH ROW
    EXECUTE FUNCTION public.set_updated_at();

CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_display_name TEXT;
    v_target_stack TEXT;
BEGIN
    v_display_name := NULLIF(btrim(NEW.raw_user_meta_data ->> 'display_name'), '');
    IF v_display_name IS NOT NULL THEN
        v_display_name := left(v_display_name, 120);
    END IF;

    v_target_stack := NEW.raw_user_meta_data ->> 'target_stack';
    IF v_target_stack NOT IN ('node-sql', 'java-sql') OR v_target_stack IS NULL THEN
        v_target_stack := 'node-sql';
    END IF;

    INSERT INTO public.profiles (id, display_name, target_stack)
    VALUES (NEW.id, v_display_name, v_target_stack)
    ON CONFLICT (id) DO NOTHING;

    RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.handle_new_user() FROM PUBLIC;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
    AFTER INSERT ON auth.users
    FOR EACH ROW
    EXECUTE FUNCTION public.handle_new_user();

-- ---------------------------------------------------------------------------
-- 2. public.tasks
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.tasks (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    slug TEXT NOT NULL UNIQUE
        CHECK (slug ~ '^[a-z0-9]+(?:-[a-z0-9]+)*$' AND char_length(slug) <= 120),
    title TEXT NOT NULL CHECK (char_length(title) BETWEEN 1 AND 200),
    stack TEXT NOT NULL CHECK (stack IN ('node-sql', 'java-sql')),
    mode TEXT NOT NULL CHECK (mode IN ('workbench', 'spot-the-bug')),
    concept_tag TEXT NOT NULL CHECK (char_length(concept_tag) BETWEEN 1 AND 80),
    difficulty TEXT NOT NULL CHECK (difficulty IN ('easy', 'medium', 'hard')),
    scenario_md TEXT NOT NULL CHECK (char_length(scenario_md) > 0),
    starter_code TEXT NOT NULL CHECK (char_length(starter_code) > 0),
    test_code TEXT NOT NULL CHECK (char_length(test_code) > 0),
    spot_bug_line INT NULL CHECK (spot_bug_line IS NULL OR spot_bug_line >= 1),
    spot_options_json JSONB NULL,
    -- Stored separately from spot_options_json so option payloads remain answer-key-free.
    spot_correct_option_id TEXT NULL
        CHECK (spot_correct_option_id IS NULL OR char_length(spot_correct_option_id) BETWEEN 1 AND 80),
    hints_json JSONB NOT NULL
        CHECK (jsonb_typeof(hints_json) = 'array' AND jsonb_array_length(hints_json) = 3),
    variant_of_task_id UUID NULL REFERENCES public.tasks(id) ON DELETE SET NULL,
    is_active BOOLEAN NOT NULL DEFAULT true,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT tasks_spot_fields_check CHECK (
        (
            mode = 'spot-the-bug'
            AND spot_bug_line IS NOT NULL
            AND spot_options_json IS NOT NULL
            AND jsonb_typeof(spot_options_json) = 'array'
            AND jsonb_array_length(spot_options_json) >= 2
            AND spot_correct_option_id IS NOT NULL
        )
        OR
        (
            mode = 'workbench'
            AND spot_bug_line IS NULL
            AND spot_options_json IS NULL
            AND spot_correct_option_id IS NULL
        )
    ),
    CONSTRAINT tasks_no_self_variant CHECK (
        variant_of_task_id IS NULL OR variant_of_task_id <> id
    )
);

-- ---------------------------------------------------------------------------
-- 3. public.attempts
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.attempts (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    task_id UUID NOT NULL REFERENCES public.tasks(id) ON DELETE RESTRICT,
    status TEXT NOT NULL DEFAULT 'in_progress'
        CHECK (status IN ('in_progress', 'passed', 'failed')),
    code_submitted TEXT CHECK (code_submitted IS NULL OR char_length(code_submitted) <= 20000),
    selected_line INT NULL CHECK (selected_line IS NULL OR selected_line >= 1),
    selected_option_id TEXT NULL
        CHECK (selected_option_id IS NULL OR char_length(selected_option_id) <= 80),
    test_output_json JSONB NULL,
    tests_passed BOOLEAN NOT NULL DEFAULT false,
    hints_used_count INT NOT NULL DEFAULT 0
        CHECK (hints_used_count >= 0 AND hints_used_count <= 3),
    explanation_text TEXT CHECK (explanation_text IS NULL OR char_length(explanation_text) <= 2000),
    explanation_feedback_json JSONB NULL,
    started_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    completed_at TIMESTAMPTZ NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

DROP TRIGGER IF EXISTS trg_attempts_updated_at ON public.attempts;
CREATE TRIGGER trg_attempts_updated_at
    BEFORE UPDATE ON public.attempts
    FOR EACH ROW
    EXECUTE FUNCTION public.set_updated_at();

-- ---------------------------------------------------------------------------
-- 4. public.hint_logs
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.hint_logs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    attempt_id UUID NOT NULL REFERENCES public.attempts(id) ON DELETE CASCADE,
    user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    hint_level INT NOT NULL CHECK (hint_level IN (1, 2, 3)),
    requested_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT hint_logs_attempt_level_unique UNIQUE (attempt_id, hint_level)
);

-- ---------------------------------------------------------------------------
-- 5. public.proof_records
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.proof_records (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    concept_tag TEXT NOT NULL CHECK (char_length(concept_tag) BETWEEN 1 AND 80),
    baseline_attempt_id UUID NOT NULL REFERENCES public.attempts(id) ON DELETE RESTRICT,
    variant_attempt_id UUID NOT NULL REFERENCES public.attempts(id) ON DELETE RESTRICT,
    share_slug TEXT NOT NULL
        CHECK (share_slug ~ '^[a-z0-9]+(?:-[a-z0-9]+)*$' AND char_length(share_slug) <= 120),
    is_public BOOLEAN NOT NULL DEFAULT false,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT proof_records_distinct_attempts CHECK (baseline_attempt_id <> variant_attempt_id)
);

-- ---------------------------------------------------------------------------
-- Indexes
-- ---------------------------------------------------------------------------

CREATE INDEX IF NOT EXISTS idx_attempts_user_created_at
    ON public.attempts (user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_attempts_task_id
    ON public.attempts (task_id);

CREATE INDEX IF NOT EXISTS idx_hint_logs_attempt_id
    ON public.hint_logs (attempt_id);

CREATE INDEX IF NOT EXISTS idx_proof_records_user_id
    ON public.proof_records (user_id);

CREATE UNIQUE INDEX IF NOT EXISTS idx_proof_records_share_slug
    ON public.proof_records (share_slug);

CREATE INDEX IF NOT EXISTS idx_tasks_concept_tag_mode
    ON public.tasks (concept_tag, mode);

-- ---------------------------------------------------------------------------
-- Column-level privilege hardening for public.tasks
-- ---------------------------------------------------------------------------
-- FastAPI accesses tasks through the service_role key and strictly strips private
-- columns before returning TaskPublic DTOs. Direct client queries using anon or
-- authenticated keys may only select public task columns.

REVOKE ALL ON public.tasks FROM anon, authenticated;
GRANT SELECT (
    id,
    slug,
    title,
    stack,
    mode,
    concept_tag,
    difficulty,
    scenario_md,
    starter_code,
    spot_options_json,
    variant_of_task_id,
    is_active,
    created_at
) ON public.tasks TO anon, authenticated;
GRANT ALL ON public.tasks TO service_role;

-- ---------------------------------------------------------------------------
-- Row Level Security (RLS)
-- ---------------------------------------------------------------------------

ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tasks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.attempts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.hint_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.proof_records ENABLE ROW LEVEL SECURITY;

-- profiles: owner SELECT / INSERT / UPDATE only
DROP POLICY IF EXISTS profiles_select_own ON public.profiles;
CREATE POLICY profiles_select_own
    ON public.profiles
    FOR SELECT
    TO authenticated
    USING (auth.uid() = id);

DROP POLICY IF EXISTS profiles_insert_own ON public.profiles;
CREATE POLICY profiles_insert_own
    ON public.profiles
    FOR INSERT
    TO authenticated
    WITH CHECK (auth.uid() = id);

DROP POLICY IF EXISTS profiles_update_own ON public.profiles;
CREATE POLICY profiles_update_own
    ON public.profiles
    FOR UPDATE
    TO authenticated
    USING (auth.uid() = id)
    WITH CHECK (auth.uid() = id);

-- tasks: active tasks readable by authenticated & anon users
-- (hidden columns are revoked above; FastAPI controls field projection)
DROP POLICY IF EXISTS tasks_select_active ON public.tasks;
CREATE POLICY tasks_select_active
    ON public.tasks
    FOR SELECT
    TO anon, authenticated
    USING (is_active = true);

-- attempts: strictly owner SELECT / INSERT / UPDATE
-- Note: production grading writes (tests_passed, status, test_output_json) are
-- performed server-side by FastAPI via service_role.
DROP POLICY IF EXISTS attempts_select_own ON public.attempts;
CREATE POLICY attempts_select_own
    ON public.attempts
    FOR SELECT
    TO authenticated
    USING (auth.uid() = user_id);

DROP POLICY IF EXISTS attempts_insert_own ON public.attempts;
CREATE POLICY attempts_insert_own
    ON public.attempts
    FOR INSERT
    TO authenticated
    WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS attempts_update_own ON public.attempts;
CREATE POLICY attempts_update_own
    ON public.attempts
    FOR UPDATE
    TO authenticated
    USING (auth.uid() = user_id)
    WITH CHECK (auth.uid() = user_id);

-- hint_logs: strictly owner SELECT / INSERT / UPDATE (with attempt ownership check)
DROP POLICY IF EXISTS hint_logs_select_own ON public.hint_logs;
CREATE POLICY hint_logs_select_own
    ON public.hint_logs
    FOR SELECT
    TO authenticated
    USING (auth.uid() = user_id);

DROP POLICY IF EXISTS hint_logs_insert_own ON public.hint_logs;
CREATE POLICY hint_logs_insert_own
    ON public.hint_logs
    FOR INSERT
    TO authenticated
    WITH CHECK (
        auth.uid() = user_id
        AND EXISTS (
            SELECT 1
            FROM public.attempts a
            WHERE a.id = attempt_id
              AND a.user_id = auth.uid()
        )
    );

DROP POLICY IF EXISTS hint_logs_update_own ON public.hint_logs;
CREATE POLICY hint_logs_update_own
    ON public.hint_logs
    FOR UPDATE
    TO authenticated
    USING (auth.uid() = user_id)
    WITH CHECK (
        auth.uid() = user_id
        AND EXISTS (
            SELECT 1
            FROM public.attempts a
            WHERE a.id = attempt_id
              AND a.user_id = auth.uid()
        )
    );

-- proof_records: owner full CRUD + public read ONLY when is_public = true
DROP POLICY IF EXISTS proof_records_select_public ON public.proof_records;
CREATE POLICY proof_records_select_public
    ON public.proof_records
    FOR SELECT
    TO anon, authenticated
    USING (is_public = true OR auth.uid() = user_id);

DROP POLICY IF EXISTS proof_records_insert_own ON public.proof_records;
CREATE POLICY proof_records_insert_own
    ON public.proof_records
    FOR INSERT
    TO authenticated
    WITH CHECK (
        auth.uid() = user_id
        AND EXISTS (
            SELECT 1 FROM public.attempts a
            WHERE a.id = baseline_attempt_id AND a.user_id = auth.uid()
        )
        AND EXISTS (
            SELECT 1 FROM public.attempts a
            WHERE a.id = variant_attempt_id AND a.user_id = auth.uid()
        )
    );

DROP POLICY IF EXISTS proof_records_update_own ON public.proof_records;
CREATE POLICY proof_records_update_own
    ON public.proof_records
    FOR UPDATE
    TO authenticated
    USING (auth.uid() = user_id)
    WITH CHECK (
        auth.uid() = user_id
        AND EXISTS (
            SELECT 1 FROM public.attempts a
            WHERE a.id = baseline_attempt_id AND a.user_id = auth.uid()
        )
        AND EXISTS (
            SELECT 1 FROM public.attempts a
            WHERE a.id = variant_attempt_id AND a.user_id = auth.uid()
        )
    );

DROP POLICY IF EXISTS proof_records_delete_own ON public.proof_records;
CREATE POLICY proof_records_delete_own
    ON public.proof_records
    FOR DELETE
    TO authenticated
    USING (auth.uid() = user_id);
