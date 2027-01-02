import { cache } from "react";
import { notFound } from "next/navigation";
import { DryRunApiError, SlugSchema, type DryRunApiClient } from "@dryrun/shared";
import { createOptionalServerApiClient } from "@/lib/api";
import { socialMetadata } from "@/lib/social";

export async function publicRead<T>(read: (api: DryRunApiClient) => Promise<T>) {
  const api = createOptionalServerApiClient();
  if (!api) return { error: { transient: false, message: "This section is temporarily unavailable." } };
  try {
    return { data: await read(api) };
  } catch (error) {
    if (!(error instanceof DryRunApiError)) throw error;
    if (error.status === 404) notFound();
    const transient = error.category === "timeout" || error.category === "network"
      || error.status === 408 || error.status >= 500 || error.code === "INVALID_JSON";
    return { error: {
      transient,
      message: error.status === 429 ? error.message : undefined,
    } };
  }
}

// React cache deduplicates page and metadata reads only within the current request.
export const readTask = cache((slug: string) => {
  if (!SlugSchema.safeParse(slug).success) notFound();
  return publicRead((api) => api.getTask(slug));
});

export const readProof = cache((slug: string) => {
  if (!SlugSchema.safeParse(slug).success) notFound();
  return publicRead((api) => api.getPublicProof(slug));
});

export async function taskMetadata(slug: string) {
  const { data: task } = await readTask(slug);
  if (!task) return { title: "Debugging practice", robots: { index: false } };
  const drill = task.mode === "spot-the-bug";
  const action = drill ? "Find the buggy line and identify the root cause" : "Repair the code and verify your fix with automated tests";
  return socialMetadata(
    task.title,
    `${action} in this ${task.difficulty} ${task.stack} challenge on ${task.concept_tag}.`,
    `/${drill ? "drills" : "arena"}/${task.slug}`
  );
}
