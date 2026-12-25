-- DryRun Security & RLS Lockdown Migration (002_security_rls_hardening.sql)
--
-- SAFE TO RUN DIRECTLY IN THE SUPABASE SQL EDITOR.
-- This migration is fully idempotent and may be re-run safely at any time.
--
-- Client access audit (Sprint 4 Security Pass):
--   - apps/web and apps/mobile make ZERO direct queries to public.tasks,
--     public.attempts, public.hint_logs, public.proof_records, or public.profiles
--     via supabase.from(...) or supabase.rpc(...).
--   - All catalog reads, grading writes, hint releases, and proof card creation/
--     public sharing flow exclusively through the FastAPI backend using
--     service_role credentials (which bypass RLS server-side).
--
-- Security guarantees enforced below:
--   1. public.tasks: Completely revokes direct anon/authenticated SELECT access
--      so the public publishable/anon key in Vercel or the Android APK can never
--      query /rest/v1/tasks?select=* to read hidden tests, bug lines, or hints.
--   2. public.attempts, public.hint_logs, public.proof_records:
--      - Zero access for anon (no reads, no writes, no public proof enumeration
--        via PostgREST — public proofs are served solely by FastAPI).
--      - Authenticated clients are strictly read-only on their own rows
--        (auth.uid() = user_id); direct INSERT/UPDATE/DELETE are revoked so no
--        client can forge tests_passed = true, reset hints_used_count, or
--        fabricate proof records via Supabase REST.
--   3. public.profiles: Strict owner-only SELECT/INSERT/UPDATE for authenticated
--      users (auth.uid() = id); zero anon access; DELETE revoked.
--   4. SECURITY DEFINER trigger helper handle_new_user() revoked from PUBLIC,
--      anon, and authenticated roles.

-- Ensure Row Level Security remains enabled on every application table.
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tasks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.attempts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.hint_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.proof_records ENABLE ROW LEVEL SECURITY;

-- Lock down SECURITY DEFINER trigger function.
REVOKE ALL ON FUNCTION public.handle_new_user() FROM PUBLIC, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 1. public.tasks — Server-only access (FastAPI service_role)
-- ---------------------------------------------------------------------------

DROP POLICY IF EXISTS tasks_select_active ON public.tasks;
REVOKE ALL ON TABLE public.tasks FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.tasks TO service_role;

-- ---------------------------------------------------------------------------
-- 2. public.profiles — Owner-only read/create/update (no anon, no delete)
-- ---------------------------------------------------------------------------

REVOKE ALL ON TABLE public.profiles FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON TABLE public.profiles TO authenticated;
GRANT ALL ON TABLE public.profiles TO service_role;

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

-- ---------------------------------------------------------------------------
-- 3. public.attempts — Owner read-only; mutations strictly via service_role
-- ---------------------------------------------------------------------------

DROP POLICY IF EXISTS attempts_select_own ON public.attempts;
DROP POLICY IF EXISTS attempts_insert_own ON public.attempts;
DROP POLICY IF EXISTS attempts_update_own ON public.attempts;
DROP POLICY IF EXISTS attempts_delete_own ON public.attempts;

REVOKE ALL ON TABLE public.attempts FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.attempts TO authenticated;
GRANT ALL ON TABLE public.attempts TO service_role;

CREATE POLICY attempts_select_own
    ON public.attempts
    FOR SELECT
    TO authenticated
    USING (auth.uid() = user_id);

-- ---------------------------------------------------------------------------
-- 4. public.hint_logs — Owner read-only; mutations strictly via service_role
-- ---------------------------------------------------------------------------

DROP POLICY IF EXISTS hint_logs_select_own ON public.hint_logs;
DROP POLICY IF EXISTS hint_logs_insert_own ON public.hint_logs;
DROP POLICY IF EXISTS hint_logs_update_own ON public.hint_logs;
DROP POLICY IF EXISTS hint_logs_delete_own ON public.hint_logs;

REVOKE ALL ON TABLE public.hint_logs FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.hint_logs TO authenticated;
GRANT ALL ON TABLE public.hint_logs TO service_role;

CREATE POLICY hint_logs_select_own
    ON public.hint_logs
    FOR SELECT
    TO authenticated
    USING (auth.uid() = user_id);

-- ---------------------------------------------------------------------------
-- 5. public.proof_records — Owner read-only; mutations & public view via API
-- ---------------------------------------------------------------------------

DROP POLICY IF EXISTS proof_records_select_public ON public.proof_records;
DROP POLICY IF EXISTS proof_records_select_own ON public.proof_records;
DROP POLICY IF EXISTS proof_records_insert_own ON public.proof_records;
DROP POLICY IF EXISTS proof_records_update_own ON public.proof_records;
DROP POLICY IF EXISTS proof_records_delete_own ON public.proof_records;

REVOKE ALL ON TABLE public.proof_records FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.proof_records TO authenticated;
GRANT ALL ON TABLE public.proof_records TO service_role;

CREATE POLICY proof_records_select_own
    ON public.proof_records
    FOR SELECT
    TO authenticated
    USING (auth.uid() = user_id);
