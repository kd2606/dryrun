import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { ProofsClient } from "@/components/proofs/proofs-client";
import { getOptionalServerSession } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Attempts & Proof Cards",
};

export default async function ProofsPage() {
  const session = await getOptionalServerSession();
  if (!session.user) {
    redirect("/login?next=/proofs");
  }

  return (
    <div className="mx-auto max-w-5xl px-4 py-10 sm:px-6">
      <div className="mb-8">
        <h1 className="text-2xl font-semibold tracking-tight text-zinc-50">
          Attempts &amp; Proof Cards
        </h1>
        <p className="mt-1.5 text-sm text-zinc-400">
          Resume debugging attempts, link passed baseline + unseen variant pairs, and control public
          visibility.
        </p>
      </div>
      <ProofsClient />
    </div>
  );
}
