"use client";

import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Loader2, RefreshCw } from "lucide-react";

// The first server read and four refreshes each have an eight-second deadline.
const delays = [2_000, 5_000, 10_000, 16_000];

export function ReadRecovery({
  loading = false,
  transient = false,
  message,
}: {
  loading?: boolean;
  transient?: boolean;
  message?: string;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [attempt, setAttempt] = useState(0);
  const [slow, setSlow] = useState(false);
  const delay = transient ? delays[attempt] : undefined;

  useEffect(() => {
    if (!loading) return;
    const timer = setTimeout(() => setSlow(true), 1200);
    return () => clearTimeout(timer);
  }, [loading]);

  useEffect(() => {
    if (delay === undefined || pending || loading) return;
    const timer = setTimeout(() => {
      startTransition(() => {
        setAttempt((n) => n + 1);
        router.refresh();
      });
    }, delay);
    return () => clearTimeout(timer);
  }, [delay, pending, loading, router]);

  const waiting = loading || pending || delay !== undefined;
  return (
    <div className="mx-auto flex max-w-3xl flex-wrap items-center gap-4 rounded-xl border border-line bg-surface p-5">
      {waiting && <Loader2 className="h-5 w-5 animate-spin text-emerald-400" aria-hidden />}
      <div role="status" className="min-w-[12rem] flex-1">
        <p className="text-sm font-medium text-zinc-100">
          {loading && !slow ? "Loading…" : waiting ? "Waking up the grading server..." : "Unable to load this section"}
        </p>
        <p className="mt-1 text-xs leading-5 text-zinc-400">
          {waiting ? "The first connection can take about a minute. This page will update automatically."
            : message ?? "The server is taking longer than usual. Check your connection and try again."}
        </p>
      </div>
      {!loading && (
        <button
          type="button"
          disabled={pending}
          onClick={() => startTransition(() => {
            setAttempt(0);
            router.refresh();
          })}
          className="inline-flex min-h-11 items-center gap-2 rounded-md border border-line-strong bg-elevated px-4 text-sm hover:border-emerald-500/60 disabled:opacity-50"
        >
          <RefreshCw className="h-4 w-4" aria-hidden /> Retry
        </button>
      )}
    </div>
  );
}
