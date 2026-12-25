import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { DryRunApiError, type TaskPublic } from "@dryrun/shared";
import { ErrorBanner } from "@/components/error-banner";
import { WorkbenchClient } from "@/components/workbench/workbench-client";
import { createOptionalServerApiClient } from "@/lib/api";
import { getOptionalServerSession } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Arena Workbench",
};

export default async function ArenaPage({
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
          message="Set NEXT_PUBLIC_API_URL in apps/web/.env.local to load workbench tasks."
        />
      </div>
    );
  }

  let task: TaskPublic;
  let allWorkbenchTasks: TaskPublic[] = [];
  try {
    task = await api.getTask(slug);
    const listResponse = await api.listTasks({ mode: "workbench" });
    allWorkbenchTasks = listResponse.tasks;
  } catch (err) {
    if (err instanceof DryRunApiError && err.status === 404) {
      notFound();
    }
    return (
      <div className="mx-auto max-w-3xl px-4 py-12 sm:px-6">
        <ErrorBanner
          title="Unable to load task"
          code={err instanceof DryRunApiError ? err.code : undefined}
          message={err instanceof Error ? err.message : "Backend API request failed."}
        />
      </div>
    );
  }

  if (task.mode === "spot-the-bug") {
    redirect(`/drills/${task.slug}`);
  }

  const variantTask = allWorkbenchTasks.find((t) => t.variant_of_task_id === task.id) ?? null;
  const baselineTask = task.variant_of_task_id
    ? allWorkbenchTasks.find((t) => t.id === task.variant_of_task_id) ?? null
    : null;

  const session = await getOptionalServerSession();

  return (
    <WorkbenchClient
      task={task}
      variantTask={variantTask}
      baselineTask={baselineTask}
      isAuthenticated={Boolean(session.user)}
    />
  );
}
