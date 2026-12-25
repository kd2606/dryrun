import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { LoginForm } from "@/components/login-form";
import { sanitizeNextPath } from "@/lib/safe-redirect";
import { getOptionalServerSession } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Sign In",
};

const ERROR_MESSAGES: Record<string, string> = {
  missing_code: "Authentication callback was missing its verification code.",
  auth_callback_failed: "Unable to complete sign-in. Please try again.",
  auth_unavailable: "Supabase authentication is not configured or temporarily unreachable.",
};

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string; error?: string }>;
}) {
  const params = await searchParams;
  const safeNext = sanitizeNextPath(params.next, "/proofs");
  const session = await getOptionalServerSession();

  if (session.user) {
    redirect(safeNext);
  }

  const initialError = params.error ? ERROR_MESSAGES[params.error] ?? "Sign-in failed." : null;

  return (
    <div className="mx-auto flex min-h-[calc(100vh-3.5rem)] max-w-7xl items-center justify-center px-4 py-12 sm:px-6">
      <LoginForm nextPath={safeNext} initialError={initialError} />
    </div>
  );
}
