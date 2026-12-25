"use client";

import { useEffect } from "react";
import Link from "next/link";
import { AlertTriangle, RotateCcw } from "lucide-react";

export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.error("Unhandled route error:", error);
  }, [error]);

  return (
    <div className="mx-auto flex min-h-[60vh] max-w-xl flex-col items-center justify-center px-4 py-16 text-center">
      <div className="mb-4 flex h-12 w-12 items-center justify-center rounded-lg border border-rose-500/40 bg-rose-500/10 text-rose-400">
        <AlertTriangle className="h-6 w-6" aria-hidden="true" />
      </div>
      <h1 className="text-xl font-semibold tracking-tight text-zinc-100">
        Something went wrong
      </h1>
      <p className="mt-2 text-sm text-zinc-400">
        {error.message || "An unexpected error occurred while rendering this page."}
      </p>
      {error.digest ? (
        <p className="mt-2 font-mono text-xs text-zinc-500">Ref: {error.digest}</p>
      ) : null}
      <div className="mt-6 flex items-center gap-3">
        <button
          type="button"
          onClick={reset}
          className="inline-flex items-center gap-2 rounded-md border border-line-strong bg-elevated px-4 py-2 text-sm font-medium text-zinc-100 transition-colors hover:border-emerald-500/60"
        >
          <RotateCcw className="h-4 w-4" aria-hidden="true" />
          Try again
        </button>
        <Link
          href="/"
          className="rounded-md border border-line bg-surface px-4 py-2 text-sm text-zinc-300 transition-colors hover:text-zinc-100"
        >
          Back home
        </Link>
      </div>
    </div>
  );
}
