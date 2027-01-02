-- Apply after 002, during a coordinated API cutover. Old writers do not supply snapshots.
BEGIN;

ALTER TABLE public.hint_logs
    ADD COLUMN IF NOT EXISTS hint_text text,
    ADD COLUMN IF NOT EXISTS hint_source text;

-- Pre-003 logs never stored adapted text. Restore only the curated level already earned.
UPDATE public.hint_logs h
SET hint_text = t.hints_json ->> (h.hint_level - 1), hint_source = 'curated_static'
FROM public.attempts a JOIN public.tasks t ON t.id = a.task_id
WHERE a.id = h.attempt_id AND a.user_id = h.user_id AND h.hint_text IS NULL;

ALTER TABLE public.hint_logs
    ALTER COLUMN hint_text SET NOT NULL,
    ALTER COLUMN hint_source SET NOT NULL,
    DROP CONSTRAINT IF EXISTS hint_release_valid;
ALTER TABLE public.hint_logs ADD CONSTRAINT hint_release_valid
    CHECK (length(btrim(hint_text)) > 0 AND hint_source IN ('curated_static', 'ai_adapted'));

-- Repair interrupted pre-003 log + count writes without reducing historical counts.
UPDATE public.attempts a SET hints_used_count = h.max_level
FROM (SELECT user_id, attempt_id, max(hint_level) AS max_level
      FROM public.hint_logs GROUP BY user_id, attempt_id) h
WHERE a.id = h.attempt_id AND a.user_id = h.user_id AND a.hints_used_count < h.max_level;

ALTER TABLE public.proof_records
    ADD COLUMN IF NOT EXISTS evidence_snapshot jsonb,
    ADD COLUMN IF NOT EXISTS legacy_duplicate boolean NOT NULL DEFAULT false;

-- Existing links can only be frozen from the evidence still present at migration time.
-- Include inactive tasks. Never copy a different account's data into a snapshot.
WITH summaries AS (
    SELECT a.id, a.user_id, jsonb_build_object(
        'task_slug', t.slug, 'task_title', t.title,
        'tests_passed', a.tests_passed, 'completed_at', a.completed_at,
        'hints_used_count', a.hints_used_count,
        'code_diff', coalesce(a.test_output_json ->> 'code_diff', ''),
        'test_summary', CASE WHEN a.test_output_json ?& ARRAY['tests_passed', 'test_cases']
                            THEN a.test_output_json - 'code_diff' END,
        'explanation_text', a.explanation_text,
        'explanation_feedback', a.explanation_feedback_json
    ) AS evidence
    FROM public.attempts a JOIN public.tasks t ON t.id = a.task_id
    WHERE EXISTS (SELECT 1 FROM public.proof_records p
                  WHERE p.evidence_snapshot IS NULL
                    AND a.id IN (p.baseline_attempt_id, p.variant_attempt_id))
)
UPDATE public.proof_records p
SET evidence_snapshot = jsonb_build_object('baseline', b.evidence, 'variant', v.evidence)
FROM summaries b, summaries v
WHERE p.evidence_snapshot IS NULL
  AND b.id = p.baseline_attempt_id AND v.id = p.variant_attempt_id
  AND b.user_id = p.user_id AND v.user_id = p.user_id;

ALTER TABLE public.proof_records ALTER COLUMN evidence_snapshot SET NOT NULL;

-- Preserve all legacy URLs and their independent visibility. The oldest card wins retries.
WITH ranked AS (
    SELECT id, row_number() OVER (
        PARTITION BY user_id, baseline_attempt_id, variant_attempt_id ORDER BY created_at, id
    ) AS position
    FROM public.proof_records
    WHERE NOT legacy_duplicate
)
UPDATE public.proof_records p SET legacy_duplicate = true
FROM ranked r WHERE p.id = r.id AND r.position > 1;

CREATE UNIQUE INDEX IF NOT EXISTS proof_records_canonical_pair
    ON public.proof_records (user_id, baseline_attempt_id, variant_attempt_id)
    WHERE NOT legacy_duplicate;

CREATE OR REPLACE FUNCTION public.guard_proof_evidence()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
BEGIN
    IF TG_OP = 'INSERT' THEN
        IF NEW.legacy_duplicate OR jsonb_typeof(NEW.evidence_snapshot) IS DISTINCT FROM 'object'
            OR NOT (NEW.evidence_snapshot ?& ARRAY['baseline', 'variant']) THEN
            RAISE EXCEPTION 'Invalid proof evidence';
        END IF;
    ELSIF (to_jsonb(NEW) - 'is_public') IS DISTINCT FROM (to_jsonb(OLD) - 'is_public') THEN
        RAISE EXCEPTION 'Only proof visibility may change';
    END IF;
    RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS proof_evidence_immutable ON public.proof_records;
CREATE TRIGGER proof_evidence_immutable BEFORE INSERT OR UPDATE ON public.proof_records
    FOR EACH ROW EXECUTE FUNCTION public.guard_proof_evidence();

-- Leave the post-pass explanation and hint workflows available, but never permit
-- another writer to replace an existing final grade directly.
CREATE OR REPLACE FUNCTION public.guard_final_grade()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
BEGIN
    IF OLD.completed_at IS NOT NULL OR OLD.tests_passed OR OLD.status = 'passed'
       OR EXISTS (SELECT 1 FROM public.proof_records
                  WHERE OLD.id IN (baseline_attempt_id, variant_attempt_id)) THEN
        RAISE EXCEPTION 'Final grades require a new attempt';
    END IF;
    RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS final_grade_immutable ON public.attempts;
CREATE TRIGGER final_grade_immutable BEFORE UPDATE OF
    user_id, task_id, status, code_submitted, selected_line, selected_option_id,
    test_output_json, tests_passed, completed_at
    ON public.attempts FOR EACH ROW EXECUTE FUNCTION public.guard_final_grade();
REVOKE ALL ON FUNCTION public.guard_final_grade() FROM PUBLIC, anon, authenticated;

-- Decide whether to fork under the same lock as the grade write. Two concurrent
-- submissions can never overwrite the first passing result.
CREATE OR REPLACE FUNCTION public.save_submission(
    p_attempt_id uuid, p_user_id uuid, p_status text, p_code text, p_output jsonb,
    p_passed boolean, p_completed_at timestamptz, p_line integer DEFAULT NULL,
    p_option text DEFAULT NULL, p_explanation text DEFAULT NULL
) RETURNS SETOF public.attempts
LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
    original public.attempts%ROWTYPE;
    target_id uuid := p_attempt_id;
BEGIN
    SELECT * INTO original FROM public.attempts
    WHERE id = p_attempt_id AND user_id = p_user_id FOR UPDATE;
    IF NOT FOUND THEN RETURN; END IF;

    IF original.completed_at IS NOT NULL OR original.tests_passed OR original.status = 'passed'
       OR EXISTS (SELECT 1 FROM public.proof_records
                  WHERE p_attempt_id IN (baseline_attempt_id, variant_attempt_id)) THEN
        INSERT INTO public.attempts (user_id, task_id, hints_used_count, started_at)
        VALUES (p_user_id, original.task_id, original.hints_used_count, least(now(), p_completed_at))
        RETURNING id INTO target_id;

        INSERT INTO public.hint_logs (attempt_id, user_id, hint_level, requested_at, hint_text, hint_source)
        SELECT target_id, user_id, hint_level, requested_at, hint_text, hint_source
        FROM public.hint_logs WHERE attempt_id = p_attempt_id AND user_id = p_user_id;
    END IF;

    RETURN QUERY UPDATE public.attempts
    SET status = p_status, code_submitted = p_code, test_output_json = p_output,
        selected_line = p_line, selected_option_id = p_option,
        explanation_text = p_explanation, explanation_feedback_json = NULL,
        tests_passed = p_passed, completed_at = p_completed_at
    WHERE id = target_id AND user_id = p_user_id RETURNING *;
END;
$$;

CREATE OR REPLACE FUNCTION public.release_hint(
    p_attempt_id uuid, p_user_id uuid, p_level integer, p_text text, p_source text
) RETURNS TABLE (attempt_id uuid, hint_level integer, hint_text text, hint_source text,
                 hints_used_count integer, requested_at timestamptz)
LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
    used integer;
BEGIN
    SELECT a.hints_used_count INTO used FROM public.attempts a
    WHERE a.id = p_attempt_id AND a.user_id = p_user_id FOR UPDATE;
    IF NOT FOUND THEN RETURN; END IF;

    IF NOT EXISTS (SELECT 1 FROM public.hint_logs h
                   WHERE h.attempt_id = p_attempt_id AND h.hint_level = p_level) THEN
        IF p_level <> used + 1 THEN
            RAISE EXCEPTION 'Invalid hint sequence' USING ERRCODE = 'PT409';
        END IF;
        INSERT INTO public.hint_logs (attempt_id, user_id, hint_level, hint_text, hint_source)
        VALUES (p_attempt_id, p_user_id, p_level, p_text, p_source);
        UPDATE public.attempts SET hints_used_count = p_level
        WHERE id = p_attempt_id AND user_id = p_user_id;
        used := p_level;
    END IF;
    RETURN QUERY SELECT h.attempt_id, h.hint_level, h.hint_text, h.hint_source, used, h.requested_at
    FROM public.hint_logs h WHERE h.attempt_id = p_attempt_id
      AND h.user_id = p_user_id AND h.hint_level = p_level;
END;
$$;

REVOKE ALL ON FUNCTION public.guard_proof_evidence() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.save_submission(uuid,uuid,text,text,jsonb,boolean,timestamptz,integer,text,text)
    FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.release_hint(uuid,uuid,integer,text,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.save_submission(uuid,uuid,text,text,jsonb,boolean,timestamptz,integer,text,text)
    TO service_role;
GRANT EXECUTE ON FUNCTION public.release_hint(uuid,uuid,integer,text,text) TO service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;
