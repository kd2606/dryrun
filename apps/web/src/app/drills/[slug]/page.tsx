import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { DryRunApiError, type TaskPublic } from "@dryrun/shared";
import { SpotDrillClient } from "@/components/drills/spot-drill-client";
import { ErrorBanner } from "@/components/error-banner";
import { createOptionalServerApiClient } from "@/lib/api";
import { getOptionalServerSession } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Spot-the-Bug Drill",
};

export default async function DrillPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const api = createOptionalServerApiClient();
  if (!api) {
    return (
      <div className="mx-auto max-w-3xl px-4 py-12 sm:px-6">
        <ErrorBanner
          title="API not configured"
          message="Set NEXT_PUBLIC_API_URL in apps/web/.env.local to load spot-the-bug drills."
        />
      </div>
    );
  }

  let task: TaskPublic;
  try {
    task = await api.getTask(slug);
  } catch (err) {
    if (err instanceof DryRunApiError && err.status === 404) {
      notFound();
    }
    return (
      <div className="mx-auto max-w-3xl px-4 py-12 sm:px-6">
        <ErrorBanner
          title="Unable to load drill"
          code={err instanceof DryRunApiError ? err.code : undefined}
          message={err instanceof Error ? err.message : "Backend API request failed."}
        />
      </div>
    );
  }

  if (task.mode === "workbench") {
    redirect(`/arena/${task.slug}`);
  }

  const session = await getOptionalServerSession();

  return <SpotDrillClient task={task} isAuthenticated={Boolean(session.user)} />;
}
