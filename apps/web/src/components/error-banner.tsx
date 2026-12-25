import { AlertTriangle, X } from "lucide-react";

interface ErrorBannerProps {
  title?: string;
  message: string;
  code?: string;
  onDismiss?: () => void;
}

export function ErrorBanner({
  title = "Action failed",
  message,
  code,
  onDismiss,
}: ErrorBannerProps) {
  return (
    <div
      role="alert"
      className="flex items-start gap-3 rounded-lg border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-sm text-rose-200"
    >
      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" aria-hidden="true" />
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <p className="font-medium text-rose-100">{title}</p>
          {code ? (
            <span className="rounded border border-rose-500/30 bg-rose-500/15 px-1.5 py-0.5 font-mono text-[11px] text-rose-300">
              {code}
            </span>
          ) : null}
        </div>
        <p className="mt-0.5 break-words text-rose-200/90">{message}</p>
      </div>
      {onDismiss ? (
        <button
          type="button"
          onClick={onDismiss}
          aria-label="Dismiss error"
          className="rounded p-1 text-rose-300 transition-colors hover:bg-rose-500/20 hover:text-rose-100"
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      ) : null}
    </div>
  );
}
