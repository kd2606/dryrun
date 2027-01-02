import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { CheckCircle2, Info, XCircle } from "lucide-react";
import { DryRunApiError, type PublicProofCard } from "@dryrun/shared";
import { ErrorBanner } from "@/components/error-banner";
import { StatusBadge } from "@/components/status-badge";
import { UnifiedDiffViewer } from "@/components/unified-diff-viewer";
import { createOptionalServerApiClient } from "@/lib/api";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Inspectable Proof Card",
};

function formatDate(iso: string | null): string {
  if (!iso) return "—";
  return new Date(iso).toLocaleString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    timeZoneName: "short",
  });
}

export default async function PublicProofPage({
  params,
}: {
  params: Promise<{ share_slug: string }>;
}) {
  const { share_slug: shareSlug } = await params;
  const api = createOptionalServerApiClient();
  if (!api) {
    return (
      <div className="mx-auto max-w-3xl px-4 py-12 sm:px-6">
        <ErrorBanner
          title="API not configured"
          message="Set NEXT_PUBLIC_API_URL in apps/web/.env.local to load public proof cards."
        />
      </div>
    );
  }

  let card: PublicProofCard;
  try {
    card = await api.getPublicProof(shareSlug);
  } catch (err) {
    if (err instanceof DryRunApiError && err.status === 404) {
      notFound();
    }
    return (
      <div className="mx-auto max-w-3xl px-4 py-12 sm:px-6">
        <ErrorBanner
          title="Unable to load proof card"
          code={err instanceof DryRunApiError ? err.code : undefined}
          message={err instanceof Error ? err.message : "Backend API request failed."}
        />
      </div>
    );
  }

  const fb = card.variant.explanation_feedback;

  return (
    <article className="mx-auto max-w-4xl px-4 py-10 sm:px-6">
      {/* Header */}
      <header className="mb-6 rounded-xl border border-line bg-surface p-6">
        <div className="flex flex-wrap items-center gap-2">
          <StatusBadge tone="zinc">{card.concept_tag}</StatusBadge>
          <span className="font-mono text-xs text-zinc-500">/p/{card.share_slug}</span>
        </div>
        <h1 className="mt-3 text-2xl font-semibold tracking-tight text-zinc-50">
          Debugging Transfer Proof
        </h1>
        <p className="mt-1.5 text-xs text-zinc-400">
          Evidence captured {formatDate(card.created_at)}
        </p>
      </header>

      {/* Baseline vs Unseen Variant */}
      <section className="mb-6 grid gap-4 md:grid-cols-2">
        <div className="rounded-xl border border-line bg-surface p-5">
          <div className="flex items-center justify-between gap-2">
            <span className="font-mono text-[11px] uppercase tracking-wider text-zinc-400">
              Baseline Attempt
            </span>
            <StatusBadge tone={card.baseline.tests_passed ? "emerald" : "rose"}>
              {card.baseline.tests_passed ? "PASSED" : "FAILED"}
            </StatusBadge>
          </div>
          <h2 className="mt-2 text-base font-semibold text-zinc-100">
            {card.baseline.task_title}
          </h2>
          <p className="mt-1 font-mono text-xs text-zinc-500">{card.baseline.task_slug}</p>
          <dl className="mt-4 space-y-1.5 border-t border-line pt-3 text-xs">
            <div className="flex justify-between">
              <dt className="text-zinc-400">Hints used</dt>
              <dd className="font-mono text-zinc-200">{card.baseline.hints_used_count} / 3</dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-zinc-400">Completed</dt>
              <dd className="text-zinc-200">{formatDate(card.baseline.completed_at)}</dd>
            </div>
          </dl>
        </div>

        <div className="rounded-xl border border-line bg-surface p-5">
          <div className="flex items-center justify-between gap-2">
            <span className="font-mono text-[11px] uppercase tracking-wider text-amber-300">
              Unseen Variant Attempt
            </span>
            <StatusBadge tone={card.variant.tests_passed ? "emerald" : "rose"}>
              {card.variant.tests_passed ? "PASSED" : "FAILED"}
            </StatusBadge>
          </div>
          <h2 className="mt-2 text-base font-semibold text-zinc-100">
            {card.variant.task_title}
          </h2>
          <p className="mt-1 font-mono text-xs text-zinc-500">{card.variant.task_slug}</p>
          <dl className="mt-4 space-y-1.5 border-t border-line pt-3 text-xs">
            <div className="flex justify-between">
              <dt className="text-zinc-400">Hints used</dt>
              <dd className="font-mono text-zinc-200">{card.variant.hints_used_count} / 3</dd>
            </div>
            {card.variant.test_summary ? (
              <div className="flex justify-between">
                <dt className="text-zinc-400">Test suite</dt>
                <dd className="font-mono text-zinc-200">
                  {card.variant.test_summary.passed_count} passed /{" "}
                  {card.variant.test_summary.failed_count} failed (
                  {card.variant.test_summary.duration_ms} ms)
                </dd>
              </div>
            ) : null}
            <div className="flex justify-between">
              <dt className="text-zinc-400">Completed</dt>
              <dd className="text-zinc-200">{formatDate(card.variant.completed_at)}</dd>
            </div>
          </dl>
        </div>
      </section>

      {/* Variant diff */}
      <section className="mb-6 rounded-xl border border-line bg-surface p-5">
        <h2 className="mb-3 text-sm font-semibold text-zinc-100">Unseen Variant Patch Diff</h2>
        <UnifiedDiffViewer diff={card.variant.code_diff} />
      </section>

      {/* Explanation & feedback */}
      <section className="mb-6 rounded-xl border border-line bg-surface p-5">
        <h2 className="mb-3 text-sm font-semibold text-zinc-100">
          Variant Explanation &amp; Review
        </h2>
        {card.variant.explanation_text ? (
          <blockquote className="rounded-lg border border-line bg-canvas p-4 text-sm leading-relaxed text-zinc-200">
            {card.variant.explanation_text}
          </blockquote>
        ) : (
          <p className="text-xs text-zinc-400">No variant explanation was submitted.</p>
        )}

        {fb && card.variant.explanation_text ? (
          <div className="mt-4 rounded-lg border border-line bg-canvas p-4 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <StatusBadge tone={fb.verdict === "solid" ? "emerald" : "amber"}>
                {fb.verdict === "solid" ? "Solid" : "Needs Clarity"}
              </StatusBadge>
              <span className="font-mono text-[11px] text-zinc-500">
                {fb.evaluation_method === "automated_ai"
                  ? "AI review"
                  : "Deterministic fallback review"}
              </span>
            </div>
            <div className="mt-3 flex flex-wrap gap-4">
              <span className="inline-flex items-center gap-1.5 text-zinc-300">
                {fb.root_cause_identified ? (
                  <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
                ) : (
                  <XCircle className="h-3.5 w-3.5 text-rose-400" aria-hidden="true" />
                )}
                Root Cause Identified
              </span>
              <span className="inline-flex items-center gap-1.5 text-zinc-300">
                {fb.fix_mechanism_clear ? (
                  <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
                ) : (
                  <XCircle className="h-3.5 w-3.5 text-rose-400" aria-hidden="true" />
                )}
                Fix Mechanism Clear
              </span>
            </div>
            <p className="mt-3 leading-relaxed text-zinc-300">{fb.feedback}</p>
          </div>
        ) : null}
      </section>

      {/* Honest verification footer */}
      <footer className="flex items-start gap-3 rounded-xl border border-line bg-elevated px-5 py-4 text-xs text-zinc-300">
        <Info className="mt-0.5 h-4 w-4 shrink-0 text-zinc-400" aria-hidden="true" />
        <p className="leading-relaxed">{card.verification_note}</p>
      </footer>
    </article>
  );
}
