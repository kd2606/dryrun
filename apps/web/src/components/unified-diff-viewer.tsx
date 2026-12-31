interface UnifiedDiffViewerProps {
  diff: string;
  emptyMessage?: string;
}

export function UnifiedDiffViewer({
  diff,
  emptyMessage = "No code changes relative to starter code.",
}: UnifiedDiffViewerProps) {
  const trimmed = diff.trim();
  if (!trimmed) {
    return (
      <div className="rounded-lg border border-line bg-canvas px-4 py-3 font-mono text-xs text-zinc-400">
        {emptyMessage}
      </div>
    );
  }

  const lines = diff.split("\n");

  return (
    <div className="overflow-x-auto rounded-lg border border-line bg-canvas">
      <div className="border-b border-line bg-elevated px-3 py-1.5 font-mono text-[11px] text-zinc-400">
        Unified Diff · starter.js → solution.js
      </div>
      <pre className="min-w-max py-2 font-mono text-xs leading-5">
        {lines.map((line, index) => {
          let rowClass = "text-zinc-300";
          if (line.startsWith("+++") || line.startsWith("---")) {
            rowClass = "text-zinc-400 font-semibold";
          } else if (line.startsWith("@@")) {
            rowClass = "bg-zinc-800/40 text-zinc-400";
          } else if (line.startsWith("+")) {
            rowClass = "bg-emerald-500/10 text-emerald-300";
          } else if (line.startsWith("-")) {
            rowClass = "bg-rose-500/10 text-rose-300";
          }
          return (
            <span key={index} className={`block px-3 whitespace-pre ${rowClass}`}>
              {line.length > 0 ? line : " "}
            </span>
          );
        })}
      </pre>
    </div>
  );
}
