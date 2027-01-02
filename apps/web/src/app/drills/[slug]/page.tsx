import { redirect } from "next/navigation";
import { ReadRecovery } from "@/components/read-recovery";
import { SpotDrillClient } from "@/components/drills/spot-drill-client";
import { readTask, taskMetadata } from "@/lib/public-reads";
import { getOptionalServerSession } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }) {
  return taskMetadata((await params).slug);
}

export default async function DrillPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const { data: task, error } = await readTask(slug);
  if (error) return <div className="px-4 py-12"><ReadRecovery {...error} /></div>;

  if (task.mode === "workbench") {
    redirect(`/arena/${task.slug}`);
  }

  const session = await getOptionalServerSession();

  return <SpotDrillClient key={task.id} task={task} isAuthenticated={Boolean(session.user)} />;
}
