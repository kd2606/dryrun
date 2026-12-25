import Link from "next/link";
import { FileQuestion } from "lucide-react";

export default function NotFound() {
  return (
    <div className="mx-auto flex min-h-[60vh] max-w-lg flex-col items-center justify-center px-4 py-16 text-center">
      <div className="mb-4 flex h-12 w-12 items-center justify-center rounded-lg border border-line bg-elevated text-zinc-400">
        <FileQuestion className="h-6 w-6" aria-hidden="true" />
      </div>
      <h1 className="text-xl font-semibold tracking-tight text-zinc-100">
        Page not found
      </h1>
      <p className="mt-2 text-sm text-zinc-400">
        This task, drill, or proof record does not exist or is set to private.
      </p>
      <Link
        href="/"
        className="mt-6 inline-flex items-center rounded-md border border-line-strong bg-elevated px-4 py-2 text-sm font-medium text-zinc-100 transition-colors hover:border-emerald-500/60"
      >
        Return to DryRun
      </Link>
    </div>
  );
}
