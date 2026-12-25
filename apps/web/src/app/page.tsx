import Link from "next/link";
import {
  ArrowRight,
  Code2,
  Download,
  GitCompareArrows,
  Lightbulb,
  Play,
  Smartphone,
  TerminalSquare,
  Zap,
} from "lucide-react";
import type { TaskPublic } from "@dryrun/shared";
import { ErrorBanner } from "@/components/error-banner";
import { DifficultyBadge, StatusBadge } from "@/components/status-badge";
import { createOptionalServerApiClient } from "@/lib/api";
import { getOptionalAndroidApkConfig } from "@/lib/env";

export const dynamic = "force-dynamic";

async function loadCatalog(): Promise<{ tasks: TaskPublic[]; error: string | null }> {
  const api = createOptionalServerApiClient();
  if (!api) {
    return {
      tasks: [],
      error:
        "NEXT_PUBLIC_API_URL is not configured. Set it in apps/web/.env.local to load the live task catalog.",
    };
  }

  try {
    const { tasks } = await api.listTasks();
    return { tasks, error: null };
  } catch (err) {
    return {
      tasks: [],
      error:
        err instanceof Error
          ? `Unable to reach the DryRun API: ${err.message}`
          : "Unable to load tasks from the DryRun API.",
    };
  }
}

export default async function HomePage() {
  const { tasks, error } = await loadCatalog();
  const androidApk = getOptionalAndroidApkConfig();
  const workbenchTasks = tasks
    .filter((task) => task.mode === "workbench")
    .sort(
      (a, b) =>
        Number(a.variant_of_task_id !== null) - Number(b.variant_of_task_id !== null)
    );
  const drillTasks = tasks.filter((task) => task.mode === "spot-the-bug");
  const taskById = new Map(tasks.map((task) => [task.id, task]));

  return (
    <div className="mx-auto max-w-7xl px-4 pb-20 pt-14 sm:px-6 sm:pt-20">
      {/* Hero */}
      <section className="max-w-3xl">
        <div className="inline-flex items-center gap-2 rounded-full border border-line bg-surface px-3 py-1 font-mono text-[11px] text-zinc-300">
          <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" aria-hidden="true" />
          Node.js + SQLite deterministic test runner
        </div>

        <h1 className="mt-5 text-3xl font-semibold tracking-tight text-zinc-50 sm:text-5xl sm:leading-[1.1]">
          Debug real backend failures. Explain the fix. Prove transfer.
        </h1>

        <p className="mt-4 max-w-2xl text-base leading-relaxed text-zinc-400 sm:text-lg">
          Stop memorizing textbook algorithms for backend interviews. Rehearse real retry bugs,
          broken SQL joins, and double-credit webhooks against deterministic tests — with no signup
          wall before your first problem.
        </p>

        <div className="mt-8 flex flex-col gap-3 sm:flex-row sm:items-center">
          <Link
            href="/arena/retry-duplicate-registration"
            className="inline-flex min-h-[46px] items-center justify-center gap-2 rounded-md bg-emerald-500 px-5 text-sm font-semibold text-zinc-950 transition-colors hover:bg-emerald-400"
          >
            <Play className="h-4 w-4 fill-current" aria-hidden="true" />
            Start First DryRun
          </Link>
          <Link
            href="/drills/spot-sql-join-inflation"
            className="inline-flex min-h-[46px] items-center justify-center gap-2 rounded-md border border-line-strong bg-elevated px-5 text-sm font-medium text-zinc-100 transition-colors hover:border-amber-500/60 hover:text-amber-200"
          >
            <Zap className="h-4 w-4 text-amber-400" aria-hidden="true" />
            Try 3-Min Spot-the-Bug
          </Link>
        </div>
      </section>

      {/* 3-step loop */}
      <section className="mt-16 grid gap-4 border-y border-line py-8 md:grid-cols-3">
        <div className="flex items-start gap-3">
          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-line bg-surface font-mono text-xs text-rose-400">
            01
          </span>
          <div>
            <h2 className="text-sm font-semibold text-zinc-100">Attempt</h2>
            <p className="mt-1 text-sm text-zinc-400">
              Start with realistic buggy code and real failing{" "}
              <code className="font-mono text-xs text-zinc-200">node:test</code> + SQLite suites.
            </p>
          </div>
        </div>

        <div className="flex items-start gap-3">
          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-line bg-surface font-mono text-xs text-amber-400">
            02
          </span>
          <div>
            <h2 className="text-sm font-semibold text-zinc-100">Repair</h2>
            <p className="mt-1 text-sm text-zinc-400">
              Unlock graduated 1→2→3 hints only if stuck. Every hint level is logged honestly.
            </p>
          </div>
        </div>

        <div className="flex items-start gap-3">
          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-line bg-surface font-mono text-xs text-emerald-400">
            03
          </span>
          <div>
            <h2 className="text-sm font-semibold text-zinc-100">Prove</h2>
            <p className="mt-1 text-sm text-zinc-400">
              Solve the unseen variant, explain your diff, and share an inspectable proof card.
            </p>
          </div>
        </div>
      </section>

      {/* Live task catalog */}
      <section className="mt-14 space-y-10">
        {error ? (
          <ErrorBanner title="Live catalog offline" message={error} />
        ) : null}

        <div>
          <div className="mb-4 flex items-center justify-between gap-4">
            <div className="flex items-center gap-2">
              <TerminalSquare className="h-4 w-4 text-emerald-400" aria-hidden="true" />
              <h2 className="text-base font-semibold tracking-tight text-zinc-100">
                Debugging Workbench (Laptop)
              </h2>
            </div>
            <span className="font-mono text-xs text-zinc-500">
              {workbenchTasks.length} {workbenchTasks.length === 1 ? "task" : "tasks"}
            </span>
          </div>

          {workbenchTasks.length === 0 ? (
            <div className="rounded-lg border border-line bg-surface px-5 py-8 text-sm text-zinc-400">
              {error
                ? "Start the FastAPI service to populate workbench tasks."
                : "No active workbench tasks are published yet."}
            </div>
          ) : (
            <div className="grid gap-4 md:grid-cols-2">
              {workbenchTasks.map((task) => {
                const parentTask = task.variant_of_task_id
                  ? taskById.get(task.variant_of_task_id)
                  : undefined;
                return (
                  <Link
                    key={task.id}
                    href={`/arena/${task.slug}`}
                    className="group flex flex-col justify-between rounded-xl border border-line bg-surface p-5 transition-colors hover:border-line-strong hover:bg-elevated/40"
                  >
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <DifficultyBadge difficulty={task.difficulty} />
                        <StatusBadge tone="zinc">{task.concept_tag}</StatusBadge>
                        {task.variant_of_task_id ? (
                          <StatusBadge tone="amber">
                            <GitCompareArrows className="h-3 w-3" aria-hidden="true" />
                            Unseen Variant
                          </StatusBadge>
                        ) : (
                          <StatusBadge tone="emerald">Baseline</StatusBadge>
                        )}
                      </div>
                      <h3 className="mt-3 text-base font-semibold text-zinc-100 group-hover:text-emerald-300">
                        {task.title}
                      </h3>
                      <p className="mt-1.5 font-mono text-xs text-zinc-500">
                        {task.stack} · {task.slug}
                      </p>
                      {parentTask ? (
                        <p className="mt-2 text-xs text-zinc-400">
                          Transfer check for baseline:{" "}
                          <span className="text-zinc-200">{parentTask.title}</span>
                        </p>
                      ) : null}
                    </div>
                    <div className="mt-5 flex items-center gap-1.5 text-xs font-medium text-emerald-400">
                      Open Workbench
                      <ArrowRight
                        className="h-3.5 w-3.5 transition-transform group-hover:translate-x-0.5"
                        aria-hidden="true"
                      />
                    </div>
                  </Link>
                );
              })}
            </div>
          )}
        </div>

        <div>
          <div className="mb-4 flex items-center justify-between gap-4">
            <div className="flex items-center gap-2">
              <Lightbulb className="h-4 w-4 text-amber-400" aria-hidden="true" />
              <h2 className="text-base font-semibold tracking-tight text-zinc-100">
                Spot-the-Bug Drills (3-Min)
              </h2>
            </div>
            <span className="font-mono text-xs text-zinc-500">
              {drillTasks.length} {drillTasks.length === 1 ? "drill" : "drills"}
            </span>
          </div>

          {drillTasks.length === 0 ? (
            <div className="rounded-lg border border-line bg-surface px-5 py-8 text-sm text-zinc-400">
              {error
                ? "Start the FastAPI service to populate spot-the-bug drills."
                : "No active spot-the-bug drills are published yet."}
            </div>
          ) : (
            <div className="grid gap-4 md:grid-cols-2">
              {drillTasks.map((task) => (
                <Link
                  key={task.id}
                  href={`/drills/${task.slug}`}
                  className="group flex flex-col justify-between rounded-xl border border-line bg-surface p-5 transition-colors hover:border-line-strong hover:bg-elevated/40"
                >
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <DifficultyBadge difficulty={task.difficulty} />
                      <StatusBadge tone="zinc">{task.concept_tag}</StatusBadge>
                      <StatusBadge tone="zinc">
                        <Code2 className="h-3 w-3" aria-hidden="true" />
                        Root Cause
                      </StatusBadge>
                    </div>
                    <h3 className="mt-3 text-base font-semibold text-zinc-100 group-hover:text-amber-300">
                      {task.title}
                    </h3>
                    <p className="mt-1.5 font-mono text-xs text-zinc-500">
                      {task.stack} · {task.slug}
                    </p>
                  </div>
                  <div className="mt-5 flex items-center gap-1.5 text-xs font-medium text-amber-400">
                    Start 3-Min Drill
                    <ArrowRight
                      className="h-3.5 w-3.5 transition-transform group-hover:translate-x-0.5"
                      aria-hidden="true"
                    />
                  </div>
                </Link>
              ))}
            </div>
          )}
        </div>
      </section>

      {/* Android companion app download */}
      <section
        id="android-app"
        className="mt-16 scroll-mt-20 rounded-xl border border-line bg-surface p-6 sm:p-7"
      >
        <div className="flex flex-col gap-5 sm:flex-row sm:items-center sm:justify-between">
          <div className="max-w-xl">
            <div className="flex flex-wrap items-center gap-2">
              <Smartphone className="h-4 w-4 text-emerald-400" aria-hidden="true" />
              <h2 className="text-base font-semibold tracking-tight text-zinc-100">
                Android Companion App
              </h2>
              {androidApk.version ? (
                <StatusBadge tone="zinc">{androidApk.version}</StatusBadge>
              ) : null}
            </div>
            <p className="mt-2 text-sm leading-relaxed text-zinc-400">
              3-min Spot-the-Bug drills &amp; viva defense on Android. Direct beta APK — allow
              &lsquo;Install unknown apps&rsquo; when prompted.
            </p>
          </div>

          {androidApk.url ? (
            <a
              href={androidApk.url}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex min-h-[44px] shrink-0 items-center justify-center gap-2 rounded-md border border-emerald-500/50 bg-emerald-500 px-5 text-sm font-semibold text-zinc-950 transition-colors hover:bg-emerald-400"
            >
              <Download className="h-4 w-4" aria-hidden="true" />
              Download Android APK
            </a>
          ) : (
            <span
              aria-disabled="true"
              className="inline-flex min-h-[44px] shrink-0 cursor-not-allowed items-center justify-center gap-2 rounded-md border border-line bg-elevated px-5 text-sm font-medium text-zinc-500"
            >
              <Download className="h-4 w-4" aria-hidden="true" />
              Android APK build coming soon
            </span>
          )}
        </div>
      </section>
    </div>
  );
}
