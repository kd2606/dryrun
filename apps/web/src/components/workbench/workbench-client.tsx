"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  ChevronDown,
  Clock,
  GitCompareArrows,
  History,
  Lightbulb,
  Loader2,
  Lock,
  MessageSquareText,
  Play,
  RotateCcw,
  ShieldCheck,
  XCircle,
} from "lucide-react";
import {
  DryRunApiError,
  ExplanationFeedbackSchema,
  MAX_EXPLANATION_LENGTH,
  TestRunResultSchema,
  type AttemptResponse,
  type ExplanationFeedback,
  type HintLevel,
  type HintResponse,
  type TaskPublic,
  type TestRunResult,
} from "@dryrun/shared";
import { ErrorBanner } from "@/components/error-banner";
import { ScenarioMarkdown } from "@/components/scenario-markdown";
import { DifficultyBadge, StatusBadge } from "@/components/status-badge";
import { UnifiedDiffViewer } from "@/components/unified-diff-viewer";
import { CodeEditor } from "@/components/workbench/code-editor";
import { createBrowserApiClient } from "@/lib/api";
import { getOptionalSupabasePublicConfig } from "@/lib/env";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";

interface WorkbenchClientProps {
  task: TaskPublic;
  variantTask: TaskPublic | null;
  baselineTask: TaskPublic | null;
  isAuthenticated: boolean;
}

type MobileTab = "problem" | "editor" | "output";

function extractStoredTestResult(attempt: AttemptResponse): TestRunResult | null {
  const raw = attempt.test_output_json;
  if (!raw || typeof raw !== "object") return null;
  const copy: Record<string, unknown> = { ...raw };
  delete copy.code_diff;
  const parsed = TestRunResultSchema.safeParse(copy);
  return parsed.success ? parsed.data : null;
}

function extractStoredDiff(attempt: AttemptResponse): string {
  const raw = attempt.test_output_json;
  if (raw && typeof raw === "object" && typeof raw.code_diff === "string") {
    return raw.code_diff;
  }
  return "";
}

function extractStoredFeedback(attempt: AttemptResponse): ExplanationFeedback | null {
  const raw = attempt.explanation_feedback_json;
  if (!raw || typeof raw !== "object") return null;
  const parsed = ExplanationFeedbackSchema.safeParse(raw);
  return parsed.success ? parsed.data : null;
}

function formatAttemptTimestamp(iso: string): string {
  return new Date(iso).toLocaleString("en-US", {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function WorkbenchClient({
  task,
  variantTask,
  baselineTask,
  isAuthenticated,
}: WorkbenchClientProps) {
  const router = useRouter();
  const draftKey = `dryrun:draft:${task.slug}`;

  const [mounted, setMounted] = useState(false);
  const [code, setCode] = useState<string>(task.starter_code);
  const [confirmReset, setConfirmReset] = useState(false);
  const [mobileTab, setMobileTab] = useState<MobileTab>("problem");

  const [attempt, setAttempt] = useState<AttemptResponse | null>(null);
  const [taskAttempts, setTaskAttempts] = useState<AttemptResponse[]>([]);
  const [selectedHistoryId, setSelectedHistoryId] = useState<string | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [baselinePassedAttemptId, setBaselinePassedAttemptId] = useState<string | null>(null);
  const [testResult, setTestResult] = useState<TestRunResult | null>(null);
  const [codeDiff, setCodeDiff] = useState<string>("");
  const [hints, setHints] = useState<HintResponse[]>([]);
  const [hintsUsedCount, setHintsUsedCount] = useState<number>(0);

  const [explanationText, setExplanationText] = useState<string>("");
  const [explanationFeedback, setExplanationFeedback] = useState<ExplanationFeedback | null>(null);

  const [runningTests, setRunningTests] = useState(false);
  const [requestingHint, setRequestingHint] = useState(false);
  const [submittingExplanation, setSubmittingExplanation] = useState(false);
  const [creatingProof, setCreatingProof] = useState(false);
  const [hydrating, setHydrating] = useState(isAuthenticated);
  const [error, setError] = useState<{ message: string; code?: string } | null>(null);

  const actionLockRef = useRef(false);
  const activeAbortRef = useRef<AbortController | null>(null);

  const getAccessToken = useCallback(async (): Promise<string | null> => {
    if (!getOptionalSupabasePublicConfig()) return null;
    const supabase = createSupabaseBrowserClient();
    const {
      data: { session },
    } = await supabase.auth.getSession();
    return session?.access_token ?? null;
  }, []);

  const redirectToLogin = useCallback(() => {
    try {
      sessionStorage.setItem(draftKey, code);
    } catch {
      // sessionStorage may be disabled in strict private contexts.
    }
    router.push(`/login?next=${encodeURIComponent(`/arena/${task.slug}`)}`);
  }, [code, draftKey, router, task.slug]);

  useEffect(() => {
    setMounted(true);
  }, []);

  // Restore saved draft from sessionStorage on mount.
  useEffect(() => {
    try {
      const savedDraft = sessionStorage.getItem(draftKey);
      if (savedDraft !== null && savedDraft.length > 0) {
        setCode(savedDraft);
      }
    } catch {
      // Ignore storage access restrictions.
    }
  }, [draftKey]);

  // Persist editor draft continuously.
  const handleCodeChange = useCallback(
    (nextValue: string) => {
      setCode(nextValue);
      setSelectedHistoryId(null);
      setConfirmReset(false);
      try {
        sessionStorage.setItem(draftKey, nextValue);
      } catch {
        // Ignore storage access restrictions.
      }
    },
    [draftKey]
  );

  // Abort any in-flight request on unmount.
  useEffect(() => {
    return () => {
      activeAbortRef.current?.abort();
    };
  }, []);

  // Hydrate authenticated user's latest attempt for this task (and passed baseline if viewing a variant).
  useEffect(() => {
    if (!isAuthenticated) {
      setHydrating(false);
      return;
    }

    const controller = new AbortController();
    const hydrate = async () => {
      setHydrating(true);
      try {
        const api = createBrowserApiClient(getAccessToken);
        const { attempts } = await api.listAttempts(controller.signal, true);
        if (controller.signal.aborted) return;

        const matchingList = attempts.filter((a) => a.task_id === task.id);
        setTaskAttempts(matchingList);
        const matching = matchingList[0] ?? null;
        if (matching) {
          setAttempt(matching);
          setHintsUsedCount(matching.hints_used_count);
          setHints(matching.unlocked_hints ?? []);
          const storedResult = extractStoredTestResult(matching);
          if (storedResult) setTestResult(storedResult);
          const storedDiff = extractStoredDiff(matching);
          if (storedDiff) setCodeDiff(storedDiff);
          if (matching.explanation_text) setExplanationText(matching.explanation_text);
          const storedFeedback = extractStoredFeedback(matching);
          if (storedFeedback) setExplanationFeedback(storedFeedback);

          let hasDraft = false;
          try {
            const saved = sessionStorage.getItem(draftKey);
            hasDraft = saved !== null && saved.length > 0;
          } catch {
            hasDraft = false;
          }
          if (!hasDraft && matching.code_submitted) {
            setCode(matching.code_submitted);
          }
        }

        if (baselineTask) {
          const passedBaseline = attempts.find(
            (a) => a.task_id === baselineTask.id && a.tests_passed
          );
          setBaselinePassedAttemptId(passedBaseline?.id ?? null);
        }
      } catch (err) {
        if (controller.signal.aborted) return;
        if (err instanceof DryRunApiError && err.status === 401) {
          return;
        }
        setError({
          message: err instanceof Error ? err.message : "Failed to load previous attempt.",
          code: err instanceof DryRunApiError ? err.code : undefined,
        });
      } finally {
        if (!controller.signal.aborted) {
          setHydrating(false);
        }
      }
    };

    void hydrate();
    return () => controller.abort();
  }, [baselineTask, draftKey, getAccessToken, isAuthenticated, task.id]);

  const ensureAttempt = useCallback(
    async (signal: AbortSignal): Promise<AttemptResponse> => {
      if (attempt) return attempt;
      const api = createBrowserApiClient(getAccessToken);
      const created = await api.createAttempt({ task_id: task.id }, signal);
      setAttempt(created);
      setTaskAttempts((prev) => [created, ...prev.filter((item) => item.id !== created.id)]);
      setHintsUsedCount(created.hints_used_count);
      return created;
    },
    [attempt, getAccessToken, task.id]
  );

  const handleRunTests = async () => {
    if (!isAuthenticated) {
      redirectToLogin();
      return;
    }
    if (hydrating || actionLockRef.current) return;
    if (!code.trim()) {
      setError({ message: "Editor cannot be empty before running tests." });
      return;
    }

    actionLockRef.current = true;
    activeAbortRef.current?.abort();
    const controller = new AbortController();
    activeAbortRef.current = controller;

    setRunningTests(true);
    setError(null);
    setMobileTab("output");

    try {
      const api = createBrowserApiClient(getAccessToken);
      const currentAttempt = await ensureAttempt(controller.signal);
      const result = await api.submitAttempt(
        currentAttempt.id,
        { code_submitted: code },
        controller.signal
      );
      if (controller.signal.aborted) return;

      if (result.attempt.id !== currentAttempt.id) {
        setExplanationText(result.attempt.explanation_text ?? "");
        setExplanationFeedback(extractStoredFeedback(result.attempt));
        // Retries inherit previously released hints, with a new attempt ID.
        setHints((prev) => prev.map((hint) => ({ ...hint, attempt_id: result.attempt.id })));
      }
      setAttempt(result.attempt);
      setTaskAttempts((prev) => {
        const rest = prev.filter((item) => item.id !== result.attempt.id);
        return [result.attempt, ...rest];
      });
      setSelectedHistoryId(null);
      setTestResult(result.test_result);
      setCodeDiff(result.code_diff);
      setHintsUsedCount(result.attempt.hints_used_count);
    } catch (err) {
      if (controller.signal.aborted) return;
      if (err instanceof DryRunApiError && err.status === 401) {
        redirectToLogin();
        return;
      }
      setError({
        message: err instanceof Error ? err.message : "Failed to run tests.",
        code: err instanceof DryRunApiError ? err.code : undefined,
      });
    } finally {
      actionLockRef.current = false;
      setRunningTests(false);
    }
  };

  const handleRequestHint = async () => {
    if (!isAuthenticated) {
      redirectToLogin();
      return;
    }
    const nextLevelNum = hintsUsedCount + 1;
    if (hydrating || nextLevelNum > 3 || actionLockRef.current) return;
    const nextLevel = nextLevelNum as HintLevel;

    actionLockRef.current = true;
    activeAbortRef.current?.abort();
    const controller = new AbortController();
    activeAbortRef.current = controller;

    setRequestingHint(true);
    setError(null);

    try {
      const api = createBrowserApiClient(getAccessToken);
      const currentAttempt = await ensureAttempt(controller.signal);
      const response = await api.requestHint(
        currentAttempt.id,
        {
          hint_level: nextLevel,
          current_code: code.trim().length > 0 ? code : undefined,
        },
        controller.signal
      );
      if (controller.signal.aborted) return;

      setHintsUsedCount(response.hints_used_count);
      setHints((prev) => {
        const filtered = prev.filter((item) => item.hint_level !== response.hint_level);
        return [...filtered, response].sort((a, b) => a.hint_level - b.hint_level);
      });
    } catch (err) {
      if (controller.signal.aborted) return;
      if (err instanceof DryRunApiError && err.status === 401) {
        redirectToLogin();
        return;
      }
      setError({
        message: err instanceof Error ? err.message : "Failed to request hint.",
        code: err instanceof DryRunApiError ? err.code : undefined,
      });
    } finally {
      actionLockRef.current = false;
      setRequestingHint(false);
    }
  };

  // The server echoes the exact tested revision. Compare it to every editor source,
  // including restored drafts, reset and history loads.
  const testedCode = attempt?.code_submitted;
  const modified = testedCode != null && code !== testedCode;
  const testsPassed = Boolean(attempt?.tests_passed && testedCode === code);

  const handleSubmitExplanation = async () => {
    if (!attempt || !testsPassed || actionLockRef.current) return;
    if (!explanationText.trim()) {
      setError({ message: "Write 2–4 sentences explaining the root cause and fix first." });
      return;
    }

    actionLockRef.current = true;
    activeAbortRef.current?.abort();
    const controller = new AbortController();
    activeAbortRef.current = controller;

    setSubmittingExplanation(true);
    setError(null);

    try {
      const api = createBrowserApiClient(getAccessToken);
      const response = await api.explainAttempt(
        attempt.id,
        { explanation_text: explanationText.trim() },
        controller.signal
      );
      if (controller.signal.aborted) return;

      setAttempt(response.attempt);
      setTaskAttempts((prev) =>
        prev.map((item) => (item.id === response.attempt.id ? response.attempt : item))
      );
      setExplanationFeedback(response.explanation_feedback);
    } catch (err) {
      if (controller.signal.aborted) return;
      if (err instanceof DryRunApiError && err.status === 401) {
        redirectToLogin();
        return;
      }
      setError({
        message: err instanceof Error ? err.message : "Failed to evaluate explanation.",
        code: err instanceof DryRunApiError ? err.code : undefined,
      });
    } finally {
      actionLockRef.current = false;
      setSubmittingExplanation(false);
    }
  };

  const handleGenerateProof = async () => {
    if (!attempt || !testsPassed || !baselinePassedAttemptId || actionLockRef.current) {
      return;
    }

    actionLockRef.current = true;
    activeAbortRef.current?.abort();
    const controller = new AbortController();
    activeAbortRef.current = controller;

    setCreatingProof(true);
    setError(null);

    try {
      const api = createBrowserApiClient(getAccessToken);
      await api.createProof(
        {
          baseline_attempt_id: baselinePassedAttemptId,
          variant_attempt_id: attempt.id,
        },
        controller.signal
      );
      if (controller.signal.aborted) return;
      router.push("/proofs");
    } catch (err) {
      if (controller.signal.aborted) return;
      if (err instanceof DryRunApiError && err.status === 401) {
        redirectToLogin();
        return;
      }
      setError({
        message: err instanceof Error ? err.message : "Failed to create proof card.",
        code: err instanceof DryRunApiError ? err.code : undefined,
      });
    } finally {
      actionLockRef.current = false;
      setCreatingProof(false);
    }
  };

  const handleResetConfirm = () => {
    if (!confirmReset) {
      setConfirmReset(true);
      return;
    }
    setCode(task.starter_code);
    setSelectedHistoryId(null);
    setConfirmReset(false);
    try {
      sessionStorage.removeItem(draftKey);
    } catch {
      // Ignore storage access restrictions.
    }
  };

  const busy = hydrating || runningTests || requestingHint || submittingExplanation || creatingProof;
  const selectedHistoryIndex = selectedHistoryId
    ? taskAttempts.findIndex((item) => item.id === selectedHistoryId)
    : -1;
  const inspectedHistoryAttempt =
    selectedHistoryIndex > 0 ? (taskAttempts[selectedHistoryIndex] ?? null) : null;
  const displayedTestResult = inspectedHistoryAttempt
    ? extractStoredTestResult(inspectedHistoryAttempt)
    : modified ? null : testResult;
  const displayedCodeDiff = inspectedHistoryAttempt
    ? extractStoredDiff(inspectedHistoryAttempt)
    : codeDiff;
  const inspectedAttemptNumber =
    inspectedHistoryAttempt !== null ? taskAttempts.length - selectedHistoryIndex : taskAttempts.length;

  return (
    <div className="mx-auto max-w-[1440px] px-4 py-5 sm:px-6">
      {/* Task header bar */}
      <div className="mb-4 flex flex-col gap-3 rounded-xl border border-line bg-surface p-4 lg:flex-row lg:items-center lg:justify-between">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <DifficultyBadge difficulty={task.difficulty} />
            <StatusBadge tone="zinc">{task.concept_tag}</StatusBadge>
            <StatusBadge tone={task.variant_of_task_id ? "amber" : "emerald"}>
              {task.variant_of_task_id ? "Unseen Variant" : "Baseline"}
            </StatusBadge>
            <span className="font-mono text-xs text-zinc-500">{task.stack}</span>
            {modified && (
              <span role="status" className="rounded bg-amber-500/10 px-2 py-1 text-xs font-medium text-amber-300">
                Modified — rerun tests
              </span>
            )}
          </div>
          <h1 className="mt-2 truncate text-lg font-semibold tracking-tight text-zinc-50 sm:text-xl">
            {task.title}
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleResetConfirm}
            disabled={busy}
            className={`inline-flex min-h-[40px] items-center gap-1.5 rounded-md border px-3 text-xs font-medium transition-colors disabled:opacity-50 ${
              confirmReset
                ? "border-amber-500/60 bg-amber-500/15 text-amber-200"
                : "border-line bg-elevated text-zinc-300 hover:border-line-strong hover:text-zinc-100"
            }`}
          >
            <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
            {confirmReset ? "Confirm Reset" : "Reset Starter Code"}
          </button>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleRunTests}
              disabled={busy}
              className="inline-flex min-h-[40px] items-center gap-2 rounded-md bg-emerald-500 px-4 text-xs font-semibold text-zinc-950 transition-colors hover:bg-emerald-400 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {runningTests ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
              ) : (
                <Play className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
              )}
              {runningTests ? "Running Tests..." : isAuthenticated ? "Run Tests" : "Sign In & Run"}
            </button>
            <span
              className="hidden items-center rounded border border-line bg-elevated px-2 py-1 font-mono text-[10px] text-zinc-400 sm:inline-flex"
              title="Run tests with Ctrl+Enter (Windows/Linux) or Cmd+Enter (macOS)"
            >
              Ctrl+Enter
            </span>
          </div>
        </div>
      </div>

      {error ? (
        <div className="mb-4">
          <ErrorBanner
            message={error.message}
            code={error.code}
            onDismiss={() => setError(null)}
          />
        </div>
      ) : null}

      {/* Transfer variant / Proof card CTA banner */}
      {testsPassed && variantTask ? (
        <div className="mb-4 flex flex-col justify-between gap-3 rounded-xl border border-emerald-500/40 bg-emerald-500/10 p-4 sm:flex-row sm:items-center">
          <div>
            <p className="flex items-center gap-2 text-sm font-semibold text-emerald-200">
              <CheckCircle2 className="h-4 w-4 text-emerald-400" aria-hidden="true" />
              Baseline passed — ready for transfer check
            </p>
            <p className="mt-0.5 text-xs text-emerald-100/80">
              Solve the unseen variant ({variantTask.title}) to generate an inspectable proof card.
            </p>
          </div>
          <Link
            href={`/arena/${variantTask.slug}`}
            className="inline-flex min-h-[40px] shrink-0 items-center justify-center gap-1.5 rounded-md bg-emerald-500 px-4 text-xs font-semibold text-zinc-950 hover:bg-emerald-400"
          >
            <GitCompareArrows className="h-3.5 w-3.5" aria-hidden="true" />
            Open Unseen Variant
            <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
          </Link>
        </div>
      ) : null}

      {testsPassed && baselineTask ? (
        <div className="mb-4 flex flex-col justify-between gap-3 rounded-xl border border-emerald-500/40 bg-emerald-500/10 p-4 sm:flex-row sm:items-center">
          <div>
            <p className="flex items-center gap-2 text-sm font-semibold text-emerald-200">
              <ShieldCheck className="h-4 w-4 text-emerald-400" aria-hidden="true" />
              Unseen variant passed
            </p>
            <p className="mt-0.5 text-xs text-emerald-100/80">
              {baselinePassedAttemptId
                ? "You passed both baseline and unseen variant. Create a private-by-default inspectable proof card."
                : `Pass the baseline task (${baselineTask.title}) to link and generate a proof card.`}
            </p>
          </div>
          {baselinePassedAttemptId ? (
            <button
              type="button"
              onClick={handleGenerateProof}
              disabled={busy}
              className="inline-flex min-h-[40px] shrink-0 items-center justify-center gap-2 rounded-md bg-emerald-500 px-4 text-xs font-semibold text-zinc-950 hover:bg-emerald-400 disabled:opacity-60"
            >
              {creatingProof ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
              ) : (
                <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              Generate Proof Card
            </button>
          ) : (
            <Link
              href={`/arena/${baselineTask.slug}`}
              className="inline-flex min-h-[40px] shrink-0 items-center justify-center gap-1.5 rounded-md border border-emerald-500/50 bg-canvas px-4 text-xs font-medium text-emerald-200 hover:bg-elevated"
            >
              Open Baseline Task
              <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
            </Link>
          )}
        </div>
      ) : null}

      {/* Mobile tab switcher (< 1024px) */}
      <div
        role="tablist"
        aria-label="Workbench view"
        className="mb-4 grid grid-cols-3 rounded-lg border border-line bg-surface p-1 lg:hidden"
      >
        {(["problem", "editor", "output"] as const).map((tab) => (
          <button
            key={tab}
            type="button"
            role="tab"
            aria-selected={mobileTab === tab}
            onClick={() => setMobileTab(tab)}
            className={`min-h-[40px] rounded-md text-xs font-medium capitalize transition-colors ${
              mobileTab === tab ? "bg-elevated text-zinc-100" : "text-zinc-400"
            }`}
          >
            {tab}
          </button>
        ))}
      </div>

      {/* Main split pane */}
      <div className="grid gap-4 lg:grid-cols-12">
        {/* Left column: Problem + Hints + Explain */}
        <div
          className={`space-y-4 lg:col-span-5 ${
            mobileTab === "problem" ? "block" : "hidden lg:block"
          }`}
        >
          <section className="rounded-xl border border-line bg-surface p-5">
            <div className="mb-3 flex items-center justify-between">
              <h2 className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
                Scenario
              </h2>
              {hydrating ? (
                <span className="inline-flex items-center gap-1 font-mono text-[11px] text-zinc-500">
                  <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
                  Syncing attempt...
                </span>
              ) : null}
            </div>
            <ScenarioMarkdown content={task.scenario_md} />
          </section>

          {/* Graduated Hints */}
          <section className="rounded-xl border border-line bg-surface p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Lightbulb className="h-4 w-4 text-amber-400" aria-hidden="true" />
                <h2 className="text-xs font-semibold uppercase tracking-wider text-zinc-300">
                  Graduated Hints
                </h2>
              </div>
              <span className="font-mono text-[11px] text-zinc-400">
                Hints used: {hintsUsedCount} / 3 (recorded on proof)
              </span>
            </div>

            {hints.length > 0 ? (
              <div className="mt-3 space-y-2.5">
                {hints.map((hint) => (
                  <div
                    key={hint.hint_level}
                    className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-xs leading-relaxed text-amber-100"
                  >
                    <p className="mb-1 font-mono text-[11px] font-medium text-amber-300">
                      Hint {hint.hint_level} / 3 ·{" "}
                      {hint.hint_source === "ai_adapted"
                        ? "Adapted to your draft"
                        : "Curated hint"}
                    </p>
                    <p>{hint.hint_text}</p>
                  </div>
                ))}
              </div>
            ) : hintsUsedCount > 0 ? (
              <p className="mt-3 rounded-lg border border-line bg-canvas px-3 py-2 text-xs text-zinc-400">
                {hintsUsedCount} hint{hintsUsedCount === 1 ? "" : "s"} already recorded for this
                attempt. Reloading does not erase hint usage.
              </p>
            ) : (
              <p className="mt-3 text-xs text-zinc-400">
                Try solving from the scenario first. Hints unlock sequentially (1 → 2 → 3).
              </p>
            )}

            <button
              type="button"
              onClick={handleRequestHint}
              disabled={busy || hintsUsedCount >= 3}
              className="mt-3 inline-flex min-h-[40px] w-full items-center justify-center gap-2 rounded-md border border-line-strong bg-elevated px-3 text-xs font-medium text-zinc-100 transition-colors hover:border-amber-500/50 hover:text-amber-200 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {requestingHint ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
              ) : (
                <Lightbulb className="h-3.5 w-3.5 text-amber-400" aria-hidden="true" />
              )}
              {hintsUsedCount >= 3
                ? "All 3 hints unlocked"
                : isAuthenticated
                  ? `Request Hint ${hintsUsedCount + 1} / 3`
                  : "Sign In to Request Hint"}
            </button>
          </section>

          {/* Explain Your Fix */}
          <section className="rounded-xl border border-line bg-surface p-5">
            <div className="mb-3 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <MessageSquareText className="h-4 w-4 text-emerald-400" aria-hidden="true" />
                <h2 className="text-xs font-semibold uppercase tracking-wider text-zinc-300">
                  Explain Your Fix
                </h2>
              </div>
              {!testsPassed ? (
                <span className="inline-flex items-center gap-1 font-mono text-[11px] text-zinc-500">
                  <Lock className="h-3 w-3" aria-hidden="true" />
                  Pass tests first
                </span>
              ) : null}
            </div>

            {!testsPassed ? (
              <p className="rounded-lg border border-line bg-canvas px-3 py-3 text-xs text-zinc-400">
                Pass the deterministic test suite first to unlock root-cause explanation review.
              </p>
            ) : (
              <div className="space-y-3">
                <label htmlFor="explanation-input" className="block text-xs text-zinc-400">
                  Explain the root cause and how your diff fixes it in 2–4 concise sentences.
                </label>
                <textarea
                  id="explanation-input"
                  rows={4}
                  maxLength={MAX_EXPLANATION_LENGTH}
                  value={explanationText}
                  onChange={(event) => setExplanationText(event.target.value)}
                  placeholder="Example: Concurrent retries inserted duplicate rows because request_id lacked a UNIQUE constraint..."
                  className="w-full rounded-lg border border-line bg-canvas p-3 text-sm text-zinc-100 placeholder:text-zinc-500 focus:border-emerald-500/70"
                />
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono text-[11px] text-zinc-500">
                    {explanationText.length} / {MAX_EXPLANATION_LENGTH}
                  </span>
                  <button
                    type="button"
                    onClick={handleSubmitExplanation}
                    disabled={busy || !explanationText.trim()}
                    className="inline-flex min-h-[38px] items-center gap-2 rounded-md border border-emerald-500/50 bg-emerald-500/15 px-3.5 text-xs font-medium text-emerald-200 transition-colors hover:bg-emerald-500/25 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {submittingExplanation ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                    ) : null}
                    {submittingExplanation ? "Evaluating..." : "Submit Explanation"}
                  </button>
                </div>

                {explanationFeedback ? (
                  <div className="rounded-lg border border-line bg-canvas p-4 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <StatusBadge
                        tone={explanationFeedback.verdict === "solid" ? "emerald" : "amber"}
                      >
                        {explanationFeedback.verdict === "solid" ? "Solid" : "Needs Clarity"}
                      </StatusBadge>
                      <span className="font-mono text-[11px] text-zinc-500">
                        {explanationFeedback.evaluation_method === "automated_ai"
                          ? "Automated AI"
                          : "Deterministic Fallback"}
                      </span>
                    </div>

                    <div className="mt-3 flex flex-wrap gap-4">
                      <span className="inline-flex items-center gap-1.5 text-zinc-300">
                        {explanationFeedback.root_cause_identified ? (
                          <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
                        ) : (
                          <XCircle className="h-3.5 w-3.5 text-rose-400" aria-hidden="true" />
                        )}
                        Root Cause Identified
                      </span>
                      <span className="inline-flex items-center gap-1.5 text-zinc-300">
                        {explanationFeedback.fix_mechanism_clear ? (
                          <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
                        ) : (
                          <XCircle className="h-3.5 w-3.5 text-rose-400" aria-hidden="true" />
                        )}
                        Fix Mechanism Clear
                      </span>
                    </div>

                    <p className="mt-3 leading-relaxed text-zinc-200">
                      {explanationFeedback.feedback}
                    </p>

                    {explanationFeedback.follow_up_question ? (
                      <div className="mt-3 rounded border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-amber-200">
                        <span className="font-semibold">Follow-up:</span>{" "}
                        {explanationFeedback.follow_up_question}
                      </div>
                    ) : null}
                  </div>
                ) : null}
              </div>
            )}
          </section>
        </div>

        {/* Right column: Editor + Execution Output + Diff */}
        <div
          className={`space-y-4 lg:col-span-7 ${
            mobileTab === "editor" || mobileTab === "output" ? "block" : "hidden lg:block"
          }`}
        >
          <section className={mobileTab === "output" ? "hidden lg:block" : "block"}>
            <div className="mb-2 flex items-center justify-between">
              <span className="font-mono text-xs text-zinc-400">solution.js</span>
              {mounted ? (
                <span className="font-mono text-[11px] text-zinc-500">
                  Draft auto-saved in session
                </span>
              ) : null}
            </div>
            <CodeEditor
              value={code}
              onChange={handleCodeChange}
              onRunShortcut={() => void handleRunTests()}
              readOnly={runningTests || submittingExplanation || creatingProof}
            />
          </section>

          {taskAttempts.length > 1 ? (
            <section
              className={`rounded-xl border border-line bg-surface ${
                mobileTab === "editor" ? "hidden lg:block" : "block"
              }`}
            >
              <button
                type="button"
                onClick={() => setHistoryOpen((open) => !open)}
                aria-expanded={historyOpen}
                className="flex min-h-[44px] w-full items-center justify-between gap-3 px-4 py-2.5 text-left transition-colors hover:bg-elevated/40"
              >
                <span className="flex flex-wrap items-center gap-2">
                  <History className="h-4 w-4 text-zinc-400" aria-hidden="true" />
                  <span className="text-xs font-semibold uppercase tracking-wider text-zinc-300">
                    Attempt History
                  </span>
                  <span className="font-mono text-[11px] text-zinc-500">
                    {taskAttempts.length} attempts
                  </span>
                  {inspectedHistoryAttempt ? (
                    <StatusBadge tone="amber">
                      Viewing #{inspectedAttemptNumber}
                    </StatusBadge>
                  ) : null}
                </span>
                <ChevronDown
                  className={`h-4 w-4 text-zinc-400 transition-transform ${
                    historyOpen ? "rotate-180" : ""
                  }`}
                  aria-hidden="true"
                />
              </button>

              {historyOpen ? (
                <div className="divide-y divide-line border-t border-line">
                  {taskAttempts.map((item, index) => {
                    const attemptNumber = taskAttempts.length - index;
                    const isLatest = index === 0;
                    const isSelected = isLatest
                      ? selectedHistoryId === null
                      : selectedHistoryId === item.id;
                    return (
                      <div
                        key={item.id}
                        className={`flex flex-col gap-2 px-4 py-3 text-xs sm:flex-row sm:items-center sm:justify-between ${
                          isSelected ? "bg-elevated/60" : "bg-canvas/40"
                        }`}
                      >
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono font-semibold text-zinc-200">
                            #{attemptNumber}
                          </span>
                          <StatusBadge
                            tone={
                              item.tests_passed
                                ? "emerald"
                                : item.status === "failed"
                                  ? "rose"
                                  : "amber"
                            }
                          >
                            {item.tests_passed ? "passed" : item.status}
                          </StatusBadge>
                          <span className="font-mono text-[11px] text-zinc-400">
                            {item.hints_used_count} / 3 hints
                          </span>
                          {mounted ? (
                            <span className="text-[11px] text-zinc-500">
                              {formatAttemptTimestamp(item.updated_at)}
                            </span>
                          ) : null}
                          {isLatest ? (
                            <span className="font-mono text-[10px] uppercase text-emerald-400">
                              Latest
                            </span>
                          ) : null}
                        </div>

                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            onClick={() => setSelectedHistoryId(isLatest ? null : item.id)}
                            className="inline-flex min-h-[30px] items-center rounded border border-line bg-elevated px-2.5 text-[11px] font-medium text-zinc-200 hover:border-line-strong"
                          >
                            {isSelected ? "Inspecting" : "Inspect Output"}
                          </button>
                          {item.code_submitted ? (
                            <button
                              type="button"
                              disabled={runningTests}
                              onClick={() => {
                                handleCodeChange(item.code_submitted ?? task.starter_code);
                                setSelectedHistoryId(isLatest ? null : item.id);
                                setMobileTab("editor");
                              }}
                              className="inline-flex min-h-[30px] items-center rounded border border-emerald-500/40 bg-emerald-500/10 px-2.5 text-[11px] font-medium text-emerald-200 hover:bg-emerald-500/20 disabled:opacity-50"
                            >
                              Load into Editor
                            </button>
                          ) : null}
                        </div>
                      </div>
                    );
                  })}
                </div>
              ) : null}
            </section>
          ) : null}

          <section
            className={`rounded-xl border border-line bg-surface p-5 ${
              mobileTab === "editor" ? "hidden lg:block" : "block"
            }`}
          >
            <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-xs font-semibold uppercase tracking-wider text-zinc-300">
                  Deterministic Test Output
                </h2>
                {inspectedHistoryAttempt ? (
                  <>
                    <StatusBadge tone="amber">
                      Attempt #{inspectedAttemptNumber} snapshot
                    </StatusBadge>
                    <button
                      type="button"
                      onClick={() => setSelectedHistoryId(null)}
                      className="font-mono text-[11px] text-emerald-400 hover:text-emerald-300"
                    >
                      Back to latest
                    </button>
                  </>
                ) : null}
              </div>

              {displayedTestResult ? (
                <div className="flex flex-wrap items-center gap-2">
                  <StatusBadge
                    tone={
                      displayedTestResult.timed_out
                        ? "amber"
                        : displayedTestResult.tests_passed
                          ? "emerald"
                          : "rose"
                    }
                  >
                    {displayedTestResult.timed_out
                      ? "TIMED OUT"
                      : displayedTestResult.tests_passed
                        ? "PASSED"
                        : "FAILED"}
                  </StatusBadge>
                  <span className="inline-flex items-center gap-1 font-mono text-[11px] text-zinc-400">
                    <Clock className="h-3 w-3" aria-hidden="true" />
                    {displayedTestResult.duration_ms} ms
                  </span>
                  <span className="font-mono text-[11px] text-zinc-400">
                    {displayedTestResult.passed_count} passed / {displayedTestResult.failed_count} failed
                  </span>
                </div>
              ) : null}
            </div>

            {!displayedTestResult ? (
              <div className="flex items-center gap-2.5 rounded-lg border border-line bg-canvas px-4 py-6 text-xs text-zinc-400">
                <AlertCircle className="h-4 w-4 shrink-0 text-zinc-500" aria-hidden="true" />
                {inspectedHistoryAttempt
                  ? "No test run output was stored for this attempt."
                  : modified
                    ? "Modified — rerun tests to see results for this code."
                    : "Run tests to execute your code against the isolated Node.js + SQLite suite."}
              </div>
            ) : (
              <div className="space-y-4">
                <ul className="space-y-2">
                  {displayedTestResult.test_cases.map((tc, index) => (
                    <li
                      key={`${tc.name}-${index}`}
                      className={`rounded-lg border px-3 py-2.5 text-xs ${
                        tc.passed
                          ? "border-emerald-500/25 bg-emerald-500/5"
                          : "border-rose-500/30 bg-rose-500/5"
                      }`}
                    >
                      <div className="flex items-start gap-2">
                        {tc.passed ? (
                          <CheckCircle2
                            className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-400"
                            aria-hidden="true"
                          />
                        ) : (
                          <XCircle
                            className="mt-0.5 h-3.5 w-3.5 shrink-0 text-rose-400"
                            aria-hidden="true"
                          />
                        )}
                        <div className="min-w-0 flex-1">
                          <p className="font-mono text-zinc-100">{tc.name}</p>
                          {tc.message ? (
                            <pre className="mt-1.5 whitespace-pre-wrap break-words font-mono text-[11px] text-rose-300">
                              {tc.message}
                            </pre>
                          ) : null}
                        </div>
                      </div>
                    </li>
                  ))}
                </ul>

                {displayedTestResult.stderr_excerpt ? (
                  <details className="rounded-lg border border-line bg-canvas">
                    <summary className="cursor-pointer px-3 py-2 font-mono text-xs text-zinc-300 hover:text-zinc-100">
                      stderr output
                    </summary>
                    <pre className="max-h-60 overflow-auto border-t border-line p-3 font-mono text-[11px] text-rose-300">
                      {displayedTestResult.stderr_excerpt}
                    </pre>
                  </details>
                ) : null}

                <UnifiedDiffViewer diff={displayedCodeDiff} />
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
