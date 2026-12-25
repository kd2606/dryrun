"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowUpRight,
  ExternalLink,
  Globe,
  Loader2,
  Lock,
  Plus,
  ShieldCheck,
} from "lucide-react";
import {
  DryRunApiError,
  type AttemptResponse,
  type ProofRecord,
  type TaskPublic,
} from "@dryrun/shared";
import { ErrorBanner } from "@/components/error-banner";
import { CopyLinkButton } from "@/components/proofs/copy-link-button";
import { StatusBadge } from "@/components/status-badge";
import { createBrowserApiClient } from "@/lib/api";
import { getOptionalSupabasePublicConfig } from "@/lib/env";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";

function formatDate(iso: string | null): string {
  if (!iso) return "—";
  return new Date(iso).toLocaleString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function ProofsClient() {
  const router = useRouter();
  const [attempts, setAttempts] = useState<AttemptResponse[]>([]);
  const [proofs, setProofs] = useState<ProofRecord[]>([]);
  const [tasks, setTasks] = useState<TaskPublic[]>([]);
  const [loading, setLoading] = useState(true);
  const [mutatingId, setMutatingId] = useState<string | null>(null);
  const [error, setError] = useState<{ message: string; code?: string } | null>(null);

  const lockRef = useRef(false);
  const abortRef = useRef<AbortController | null>(null);

  const getAccessToken = useCallback(async (): Promise<string | null> => {
    if (!getOptionalSupabasePublicConfig()) return null;
    const supabase = createSupabaseBrowserClient();
    const {
      data: { session },
    } = await supabase.auth.getSession();
    return session?.access_token ?? null;
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    const loadAll = async () => {
      setLoading(true);
      setError(null);
      try {
        const api = createBrowserApiClient(getAccessToken);
        const [taskRes, attemptRes, proofRes] = await Promise.all([
          api.listTasks({}, controller.signal),
          api.listAttempts(controller.signal),
          api.listProofs(controller.signal),
        ]);
        if (controller.signal.aborted) return;
        setTasks(taskRes.tasks);
        setAttempts(attemptRes.attempts);
        setProofs(proofRes.proofs);
      } catch (err) {
        if (controller.signal.aborted) return;
        if (err instanceof DryRunApiError && err.status === 401) {
          router.push("/login?next=/proofs");
          return;
        }
        setError({
          message: err instanceof Error ? err.message : "Failed to load attempts and proofs.",
          code: err instanceof DryRunApiError ? err.code : undefined,
        });
      } finally {
        if (!controller.signal.aborted) {
          setLoading(false);
        }
      }
    };

    void loadAll();
    return () => {
      controller.abort();
      abortRef.current?.abort();
    };
  }, [getAccessToken, router]);

  const taskById = useMemo(() => new Map(tasks.map((t) => [t.id, t])), [tasks]);

  // Detect eligible baseline + variant pairs where both attempts passed and no proof exists yet.
  const eligiblePairs = useMemo(() => {
    const pairs: {
      key: string;
      baselineTask: TaskPublic;
      variantTask: TaskPublic;
      baselineAttempt: AttemptResponse;
      variantAttempt: AttemptResponse;
    }[] = [];

    for (const variantTask of tasks) {
      if (!variantTask.variant_of_task_id) continue;
      const baselineTask = taskById.get(variantTask.variant_of_task_id);
      if (!baselineTask) continue;

      const baselineAttempt = attempts.find(
        (a) => a.task_id === baselineTask.id && a.tests_passed
      );
      const variantAttempt = attempts.find(
        (a) => a.task_id === variantTask.id && a.tests_passed
      );
      if (!baselineAttempt || !variantAttempt) continue;

      const alreadyCreated = proofs.some(
        (p) =>
          p.baseline_attempt_id === baselineAttempt.id &&
          p.variant_attempt_id === variantAttempt.id
      );
      if (alreadyCreated) continue;

      pairs.push({
        key: `${baselineAttempt.id}:${variantAttempt.id}`,
        baselineTask,
        variantTask,
        baselineAttempt,
        variantAttempt,
      });
    }
    return pairs;
  }, [attempts, proofs, taskById, tasks]);

  const handleCreateProof = async (
    key: string,
    baselineAttemptId: string,
    variantAttemptId: string
  ) => {
    if (lockRef.current) return;
    lockRef.current = true;
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setMutatingId(key);
    setError(null);
    try {
      const api = createBrowserApiClient(getAccessToken);
      const created = await api.createProof(
        {
          baseline_attempt_id: baselineAttemptId,
          variant_attempt_id: variantAttemptId,
        },
        controller.signal
      );
      if (controller.signal.aborted) return;
      setProofs((prev) => [created.proof, ...prev]);
    } catch (err) {
      if (controller.signal.aborted) return;
      setError({
        message: err instanceof Error ? err.message : "Failed to create proof card.",
        code: err instanceof DryRunApiError ? err.code : undefined,
      });
    } finally {
      lockRef.current = false;
      setMutatingId(null);
    }
  };

  const handleToggleVisibility = async (proof: ProofRecord) => {
    if (lockRef.current) return;
    lockRef.current = true;
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setMutatingId(proof.id);
    setError(null);
    try {
      const api = createBrowserApiClient(getAccessToken);
      const updated = await api.setProofVisibility(
        proof.id,
        { is_public: !proof.is_public },
        controller.signal
      );
      if (controller.signal.aborted) return;
      setProofs((prev) => prev.map((p) => (p.id === updated.id ? updated : p)));
    } catch (err) {
      if (controller.signal.aborted) return;
      setError({
        message: err instanceof Error ? err.message : "Failed to update proof visibility.",
        code: err instanceof DryRunApiError ? err.code : undefined,
      });
    } finally {
      lockRef.current = false;
      setMutatingId(null);
    }
  };

  if (loading) {
    return (
      <div className="space-y-4">
        <div className="h-28 animate-pulse rounded-xl border border-line bg-surface" />
        <div className="h-40 animate-pulse rounded-xl border border-line bg-surface" />
      </div>
    );
  }

  return (
    <div className="space-y-8">
      {error ? (
        <ErrorBanner
          message={error.message}
          code={error.code}
          onDismiss={() => setError(null)}
        />
      ) : null}

      {/* Eligible proof builder */}
      {eligiblePairs.length > 0 ? (
        <section className="space-y-3">
          <h2 className="text-sm font-semibold text-zinc-100">Ready to Build</h2>
          {eligiblePairs.map((pair) => (
            <div
              key={pair.key}
              className="flex flex-col justify-between gap-4 rounded-xl border border-emerald-500/40 bg-emerald-500/10 p-5 sm:flex-row sm:items-center"
            >
              <div>
                <StatusBadge tone="emerald">{pair.baselineTask.concept_tag}</StatusBadge>
                <p className="mt-2 text-sm font-semibold text-emerald-100">
                  {pair.baselineTask.title} → {pair.variantTask.title}
                </p>
                <p className="mt-1 text-xs text-emerald-100/80">
                  Both baseline and unseen variant passed deterministic tests. Created cards default
                  to Private.
                </p>
              </div>
              <button
                type="button"
                disabled={mutatingId !== null}
                onClick={() =>
                  handleCreateProof(pair.key, pair.baselineAttempt.id, pair.variantAttempt.id)
                }
                className="inline-flex min-h-[42px] shrink-0 items-center justify-center gap-2 rounded-md bg-emerald-500 px-4 text-xs font-semibold text-zinc-950 hover:bg-emerald-400 disabled:opacity-60"
              >
                {mutatingId === pair.key ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                ) : (
                  <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                )}
                Create Inspectable Proof Card
              </button>
            </div>
          ))}
        </section>
      ) : null}

      {/* Proof cards */}
      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="flex items-center gap-2 text-base font-semibold tracking-tight text-zinc-100">
            <ShieldCheck className="h-4 w-4 text-emerald-400" aria-hidden="true" />
            Proof Cards
          </h2>
          <span className="font-mono text-xs text-zinc-500">{proofs.length} total</span>
        </div>

        {proofs.length === 0 ? (
          <div className="rounded-xl border border-line bg-surface p-6 text-sm text-zinc-400">
            No proof cards yet. Pass both a baseline workbench task and its linked unseen variant to
            create one.
          </div>
        ) : (
          <div className="grid gap-4">
            {proofs.map((proof) => (
              <div
                key={proof.id}
                className="flex flex-col gap-4 rounded-xl border border-line bg-surface p-5 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <StatusBadge tone="zinc">{proof.concept_tag}</StatusBadge>
                    <StatusBadge tone={proof.is_public ? "emerald" : "zinc"}>
                      {proof.is_public ? (
                        <Globe className="h-3 w-3" aria-hidden="true" />
                      ) : (
                        <Lock className="h-3 w-3" aria-hidden="true" />
                      )}
                      {proof.is_public ? "Public" : "Private"}
                    </StatusBadge>
                  </div>
                  <p className="mt-2 truncate font-mono text-xs text-zinc-300">
                    /p/{proof.share_slug}
                  </p>
                  <p className="mt-1 text-xs text-zinc-500">
                    Created {formatDate(proof.created_at)}
                  </p>
                </div>

                <div className="flex flex-wrap items-start gap-2 sm:items-center">
                  <button
                    type="button"
                    disabled={mutatingId !== null}
                    onClick={() => handleToggleVisibility(proof)}
                    className="inline-flex min-h-[36px] items-center gap-1.5 rounded-md border border-line-strong bg-elevated px-3 text-xs font-medium text-zinc-100 transition-colors hover:border-emerald-500/50 disabled:opacity-50"
                  >
                    {mutatingId === proof.id ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                    ) : proof.is_public ? (
                      <Lock className="h-3.5 w-3.5" aria-hidden="true" />
                    ) : (
                      <Globe className="h-3.5 w-3.5" aria-hidden="true" />
                    )}
                    {proof.is_public ? "Make Private" : "Make Public"}
                  </button>

                  <CopyLinkButton shareSlug={proof.share_slug} disabled={!proof.is_public} />

                  {proof.is_public ? (
                    <Link
                      href={`/p/${proof.share_slug}`}
                      className="inline-flex min-h-[36px] items-center gap-1.5 rounded-md border border-line bg-canvas px-3 text-xs font-medium text-emerald-300 hover:border-emerald-500/50"
                    >
                      Open Preview
                      <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                    </Link>
                  ) : null}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Past attempts */}
      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-semibold tracking-tight text-zinc-100">Attempt History</h2>
          <span className="font-mono text-xs text-zinc-500">{attempts.length} total</span>
        </div>

        {attempts.length === 0 ? (
          <div className="rounded-xl border border-line bg-surface p-6 text-sm text-zinc-400">
            No attempts recorded yet.{" "}
            <Link href="/arena/retry-duplicate-registration" className="text-emerald-400 hover:underline">
              Start your first DryRun
            </Link>
            .
          </div>
        ) : (
          <div className="overflow-x-auto rounded-xl border border-line bg-surface">
            <table className="w-full min-w-[600px] border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-line bg-elevated font-mono text-[11px] uppercase tracking-wider text-zinc-400">
                  <th className="px-4 py-3 font-medium">Task</th>
                  <th className="px-4 py-3 font-medium">Status</th>
                  <th className="px-4 py-3 font-medium">Hints</th>
                  <th className="px-4 py-3 font-medium">Updated</th>
                  <th className="px-4 py-3 text-right font-medium">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {attempts.map((att) => {
                  const task = taskById.get(att.task_id);
                  const href =
                    task?.mode === "spot-the-bug"
                      ? `/drills/${task.slug}`
                      : task
                        ? `/arena/${task.slug}`
                        : "/";
                  return (
                    <tr key={att.id} className="hover:bg-elevated/30">
                      <td className="px-4 py-3">
                        <p className="font-medium text-zinc-100">
                          {task?.title ?? att.task_id}
                        </p>
                        {task ? (
                          <p className="font-mono text-[11px] text-zinc-500">
                            {task.mode} · {task.concept_tag}
                          </p>
                        ) : null}
                      </td>
                      <td className="px-4 py-3">
                        <StatusBadge
                          tone={
                            att.tests_passed
                              ? "emerald"
                              : att.status === "failed"
                                ? "rose"
                                : "amber"
                          }
                        >
                          {att.status}
                        </StatusBadge>
                      </td>
                      <td className="px-4 py-3 font-mono text-zinc-300">
                        {att.hints_used_count} / 3
                      </td>
                      <td className="px-4 py-3 text-zinc-400">
                        {formatDate(att.updated_at)}
                      </td>
                      <td className="px-4 py-3 text-right">
                        <Link
                          href={href}
                          className="inline-flex items-center gap-1 font-medium text-emerald-400 hover:text-emerald-300"
                        >
                          Open
                          <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
                        </Link>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
