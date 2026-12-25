import type { Difficulty } from "@dryrun/shared";

type StatusTone = "emerald" | "amber" | "rose" | "zinc";

const TONE_CLASSES: Record<StatusTone, string> = {
  emerald: "border-emerald-500/35 bg-emerald-500/10 text-emerald-300",
  amber: "border-amber-500/35 bg-amber-500/10 text-amber-300",
  rose: "border-rose-500/35 bg-rose-500/10 text-rose-300",
  zinc: "border-line bg-elevated text-zinc-300",
};

export function StatusBadge({
  tone = "zinc",
  children,
  className = "",
}: {
  tone?: StatusTone;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded border px-2 py-0.5 font-mono text-[11px] font-medium uppercase tracking-wide ${TONE_CLASSES[tone]} ${className}`}
    >
      {children}
    </span>
  );
}

export function DifficultyBadge({ difficulty }: { difficulty: Difficulty }) {
  const tone: StatusTone =
    difficulty === "easy" ? "emerald" : difficulty === "medium" ? "amber" : "rose";
  return <StatusBadge tone={tone}>{difficulty}</StatusBadge>;
}
