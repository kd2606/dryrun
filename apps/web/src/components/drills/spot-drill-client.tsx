"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { CheckCircle2, Loader2, Send, XCircle, Zap } from "lucide-react";
import {
  DryRunApiError,
  type AttemptResponse,
  type SpotEvaluationResponse,
  type TaskPublic,
} from "@dryrun/shared";
import { ErrorBanner } from "@/components/error-banner";
import { ScenarioMarkdown } from "@/components/scenario-markdown";
import { DifficultyBadge, StatusBadge } from "@/components/status-badge";
import { createBrowserApiClient } from "@/lib/api";
import { getOptionalSupabasePublicConfig } from "@/lib/env";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";

interface SpotDrillClientProps {
  task: TaskPublic;
  isAuthenticated: boolean;
}

export function SpotDrillClient({ task, isAuthenticated }: SpotDrillClientProps) {
  const router = useRouter();
  const storageKey = `dryrun:drill:${task.slug}`;
  const lines = task.starter_code.split("\n");
  const options = task.spot_options_json ?? [];

  const [selectedLine, setSelectedLine] = useState<number | null>(null);
  const [selectedOptionId, setSelectedOptionId] = useState<string>("");
  const [attempt, setAttempt] = useState<AttemptResponse | null>(null);
  const [evaluationResult, setResult] = useState<SpotEvaluationResponse | null>(null);
  // Only display a grade for the task and answer currently visible.
  const result = evaluationResult && evaluationResult.attempt.task_id === task.id &&
    evaluationResult.attempt.selected_line === selectedLine &&
    evaluationResult.attempt.selected_option_id === selectedOptionId ? evaluationResult : null;
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<{ message: string; code?: string } | null>(null);

  const lockRef = useRef(false);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    try {
      const raw = sessionStorage.getItem(storageKey);
      if (raw) {
        const parsed = JSON.parse(raw) as { line?: number; optionId?: string };
        if (typeof parsed.line === "number" && parsed.line >= 1 && parsed.line <= lines.length) {
          setSelectedLine(parsed.line);
        }
        if (typeof parsed.optionId === "string" && parsed.optionId.length > 0) {
          setSelectedOptionId(parsed.optionId);
        }
      }
    } catch {
      // Ignore storage errors.
    }
    return () => {
      abortRef.current?.abort();
    };
  }, [lines.length, storageKey]);

  const persistSelection = useCallback(
    (line: number | null, optionId: string) => {
      try {
        sessionStorage.setItem(storageKey, JSON.stringify({ line, optionId }));
      } catch {
        // Ignore storage errors.
      }
    },
    [storageKey]
  );

  const getAccessToken = useCallback(async (): Promise<string | null> => {
    if (!getOptionalSupabasePublicConfig()) return null;
    const supabase = createSupabaseBrowserClient();
    const {
      data: { session },
    } = await supabase.auth.getSession();
    return session?.access_token ?? null;
  }, []);

  const redirectToLogin = useCallback(() => {
    persistSelection(selectedLine, selectedOptionId);
    router.push(`/login?next=${encodeURIComponent(`/drills/${task.slug}`)}`);
  }, [persistSelection, router, selectedLine, selectedOptionId, task.slug]);

  const handleSubmit = async () => {
    if (!isAuthenticated) {
      redirectToLogin();
      return;
    }
    if (lockRef.current) return;
    if (selectedLine === null || !selectedOptionId) {
      setError({ message: "Select both the buggy line and a root-cause option before submitting." });
      return;
    }

    lockRef.current = true;
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setSubmitting(true);
    setResult(null);
    setError(null);

    try {
      const api = createBrowserApiClient(getAccessToken);
      let currentAttempt = attempt;
      if (!currentAttempt) {
        currentAttempt = await api.createAttempt({ task_id: task.id }, controller.signal);
        if (controller.signal.aborted) return;
        setAttempt(currentAttempt);
      }
      const evaluation = await api.submitSpotAttempt(
        currentAttempt.id,
        {
          selected_line: selectedLine,
          selected_option_id: selectedOptionId,
        },
        controller.signal
      );
      if (controller.signal.aborted || abortRef.current !== controller) return;

      setAttempt(evaluation.attempt);
      setResult(evaluation);
    } catch (err) {
      if (controller.signal.aborted) return;
      if (err instanceof DryRunApiError && err.status === 401) {
        redirectToLogin();
        return;
      }
      setError({
        message: err instanceof Error ? err.message : "Failed to evaluate drill submission.",
        code: err instanceof DryRunApiError ? err.code : undefined,
      });
    } finally {
      lockRef.current = false;
      setSubmitting(false);
    }
  };

  return (
    <div className="mx-auto max-w-4xl px-4 py-8 sm:px-6">
      <div className="mb-6 rounded-xl border border-line bg-surface p-5">
        <div className="flex flex-wrap items-center gap-2">
          <DifficultyBadge difficulty={task.difficulty} />
          <StatusBadge tone="zinc">{task.concept_tag}</StatusBadge>
          <StatusBadge tone="amber">
            <Zap className="h-3 w-3" aria-hidden="true" />
            3-Min Drill
          </StatusBadge>
        </div>
        <h1 className="mt-3 text-xl font-semibold tracking-tight text-zinc-50 sm:text-2xl">
          {task.title}
        </h1>
        <div className="mt-3">
          <ScenarioMarkdown content={task.scenario_md} />
        </div>
      </div>

      {error ? (
        <div className="mb-5">
          <ErrorBanner
            message={error.message}
            code={error.code}
            onDismiss={() => setError(null)}
          />
        </div>
      ) : null}

      {/* Step 1: Select line */}
      <section className="mb-6 rounded-xl border border-line bg-surface p-5">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-zinc-100">
            1. Tap the buggy line
          </h2>
          <span className="font-mono text-xs text-zinc-400">
            {selectedLine !== null ? `Selected: Line ${selectedLine}` : "No line selected"}
          </span>
        </div>

        <div className="overflow-x-auto rounded-lg border border-line bg-canvas">
          <div role="group" aria-label="Code lines" className="min-w-max py-1">
            {lines.map((lineText, idx) => {
              const lineNumber = idx + 1;
              const isSelected = selectedLine === lineNumber;

              let rowClass = "border-l-2 border-transparent hover:bg-elevated/60 text-zinc-200";
              if (result && isSelected) {
                rowClass = result.line_correct
                  ? "border-l-2 border-emerald-400 bg-emerald-500/15 text-emerald-100"
                  : "border-l-2 border-rose-400 bg-rose-500/15 text-rose-100";
              } else if (isSelected) {
                rowClass = "border-l-2 border-amber-400 bg-amber-500/15 text-amber-100";
              }

              return (
                <button
                  key={lineNumber}
                  type="button"
                  disabled={submitting}
                  aria-pressed={isSelected}
                  onClick={() => {
                    if (lockRef.current) return;
                    setSelectedLine(lineNumber);
                    setResult(null);
                    persistSelection(lineNumber, selectedOptionId);
                  }}
                  className={`flex min-h-[44px] w-full items-center gap-4 px-3 text-left font-mono text-xs transition-colors ${rowClass}`}
                >
                  <span className="w-6 shrink-0 select-none text-right text-zinc-500">
                    {lineNumber}
                  </span>
                  <span className="whitespace-pre">{lineText.length > 0 ? lineText : " "}</span>
                </button>
              );
            })}
          </div>
        </div>
      </section>

      {/* Step 2: Select root cause */}
      <section className="mb-6 rounded-xl border border-line bg-surface p-5">
        <h2 className="mb-3 text-sm font-semibold text-zinc-100">
          2. Choose the root cause
        </h2>
        <div role="radiogroup" aria-label="Root cause options" className="space-y-2.5">
          {options.map((option) => {
            const isSelected = selectedOptionId === option.id;
            let cardClass = "border-line bg-canvas hover:border-line-strong";
            if (result && isSelected) {
              cardClass = result.option_correct
                ? "border-emerald-500/50 bg-emerald-500/10"
                : "border-rose-500/50 bg-rose-500/10";
            } else if (isSelected) {
              cardClass = "border-amber-500/50 bg-amber-500/10";
            }

            return (
              <label
                key={option.id}
                className={`flex min-h-[44px] cursor-pointer items-start gap-3 rounded-lg border p-3.5 text-sm transition-colors ${cardClass}`}
              >
                <input
                  type="radio"
                  name="spot-root-cause"
                  value={option.id}
                  disabled={submitting}
                  checked={isSelected}
                  onChange={() => {
                    if (lockRef.current) return;
                    setSelectedOptionId(option.id);
                    setResult(null);
                    persistSelection(selectedLine, option.id);
                  }}
                  className="mt-1 h-4 w-4 accent-emerald-500"
                />
                <span className="leading-relaxed text-zinc-200">{option.label}</span>
              </label>
            );
          })}
        </div>
      </section>

      {/* Submit + verdict */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <button
          type="button"
          onClick={handleSubmit}
          disabled={submitting}
          className="inline-flex min-h-[46px] items-center justify-center gap-2 rounded-md bg-emerald-500 px-6 text-sm font-semibold text-zinc-950 transition-colors hover:bg-emerald-400 disabled:cursor-not-allowed disabled:opacity-60"
        >
          {submitting ? (
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
          ) : (
            <Send className="h-4 w-4" aria-hidden="true" />
          )}
          {submitting
            ? "Checking..."
            : isAuthenticated
              ? "Check Diagnosis"
              : "Sign In & Check Diagnosis"}
        </button>

        {result ? (
          <StatusBadge tone={result.correct ? "emerald" : "rose"} className="self-start sm:self-auto">
            {result.correct ? "PASSED" : "TRY AGAIN"}
          </StatusBadge>
        ) : null}
      </div>

      {result ? (
        <div
          role="status"
          className={`mt-5 rounded-xl border p-4 text-sm ${
            result.correct
              ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-100"
              : "border-rose-500/40 bg-rose-500/10 text-rose-100"
          }`}
        >
          <div className="flex flex-wrap items-center gap-4 text-xs font-medium">
            <span className="inline-flex items-center gap-1.5">
              {result.line_correct ? (
                <CheckCircle2 className="h-4 w-4 text-emerald-400" aria-hidden="true" />
              ) : (
                <XCircle className="h-4 w-4 text-rose-400" aria-hidden="true" />
              )}
              Bug line: {result.line_correct ? "Correct" : "Incorrect"}
            </span>
            <span className="inline-flex items-center gap-1.5">
              {result.option_correct ? (
                <CheckCircle2 className="h-4 w-4 text-emerald-400" aria-hidden="true" />
              ) : (
                <XCircle className="h-4 w-4 text-rose-400" aria-hidden="true" />
              )}
              Root cause: {result.option_correct ? "Correct" : "Incorrect"}
            </span>
          </div>
          <p className="mt-2.5 leading-relaxed">{result.feedback}</p>
        </div>
      ) : null}
    </div>
  );
}
