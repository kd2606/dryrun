import { redirect } from "next/navigation";
import { ReadRecovery } from "@/components/read-recovery";
import { WorkbenchClient } from "@/components/workbench/workbench-client";
import { publicRead, readTask, taskMetadata } from "@/lib/public-reads";
import { getOptionalServerSession } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }) {
  return taskMetadata((await params).slug);
}

export default async function ArenaPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const { data: task, error } = await readTask(slug);
  if (error) return <div className="px-4 py-12"><ReadRecovery {...error} /></div>;

  if (task.mode === "spot-the-bug") {
    redirect(`/drills/${task.slug}`);
  }

  const catalog = await publicRead((api) => api.listTasks({ mode: "workbench" }));
  if (catalog.error) return <div className="px-4 py-12"><ReadRecovery {...catalog.error} /></div>;
  const allWorkbenchTasks = catalog.data.tasks;
  const variantTask = allWorkbenchTasks.find((t) => t.variant_of_task_id === task.id) ?? null;
  const baselineTask = task.variant_of_task_id
    ? allWorkbenchTasks.find((t) => t.id === task.variant_of_task_id) ?? null
    : null;

  const session = await getOptionalServerSession();

  return (
    <WorkbenchClient
      key={task.id}
      task={task}
      variantTask={variantTask}
      baselineTask={baselineTask}
      isAuthenticated={Boolean(session.user)}
    />
  );
}
