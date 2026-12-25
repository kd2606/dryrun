"use client";

import { useRef, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { CheckCircle2, Loader2, LogIn, UserPlus } from "lucide-react";
import { ErrorBanner } from "@/components/error-banner";
import { getOptionalSiteUrl } from "@/lib/env";
import { sanitizeNextPath } from "@/lib/safe-redirect";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";

interface LoginFormProps {
  nextPath: string;
  initialError?: string | null;
}

export function LoginForm({ nextPath, initialError = null }: LoginFormProps) {
  const router = useRouter();
  const safeNext = sanitizeNextPath(nextPath, "/proofs");
  const [mode, setMode] = useState<"signin" | "signup">("signin");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(initialError);
  const [confirmationMessage, setConfirmationMessage] = useState<string | null>(null);
  const submitLockRef = useRef(false);

  const handleEmailSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (submitLockRef.current) return;
    submitLockRef.current = true;
    setIsLoading(true);
    setErrorMessage(null);
    setConfirmationMessage(null);

    try {
      const supabase = createSupabaseBrowserClient();

      if (mode === "signin") {
        const { error } = await supabase.auth.signInWithPassword({
          email: email.trim(),
          password,
        });
        if (error) {
          setErrorMessage(error.message);
          return;
        }
        router.push(safeNext);
        router.refresh();
        return;
      }

      const siteOrigin = getOptionalSiteUrl() ?? window.location.origin;
      const redirectTo = `${siteOrigin}/auth/callback?next=${encodeURIComponent(safeNext)}`;
      const { data, error } = await supabase.auth.signUp({
        email: email.trim(),
        password,
        options: { emailRedirectTo: redirectTo },
      });

      if (error) {
        setErrorMessage(error.message);
        return;
      }

      if (!data.session) {
        setConfirmationMessage(
          "Check your email to confirm your account before signing in."
        );
        return;
      }

      router.push(safeNext);
      router.refresh();
    } catch (err) {
      setErrorMessage(
        err instanceof Error
          ? err.message
          : "Authentication failed. Check your configuration and try again."
      );
    } finally {
      submitLockRef.current = false;
      setIsLoading(false);
    }
  };

  const handleGoogleSignIn = async () => {
    if (submitLockRef.current) return;
    submitLockRef.current = true;
    setIsLoading(true);
    setErrorMessage(null);
    setConfirmationMessage(null);

    try {
      const supabase = createSupabaseBrowserClient();
      const siteOrigin = getOptionalSiteUrl() ?? window.location.origin;
      const redirectTo = `${siteOrigin}/auth/callback?next=${encodeURIComponent(safeNext)}`;
      const { error } = await supabase.auth.signInWithOAuth({
        provider: "google",
        options: { redirectTo },
      });
      if (error) {
        setErrorMessage(error.message);
        submitLockRef.current = false;
        setIsLoading(false);
      }
    } catch (err) {
      setErrorMessage(
        err instanceof Error
          ? err.message
          : "Unable to initiate Google sign-in right now."
      );
      submitLockRef.current = false;
      setIsLoading(false);
    }
  };

  return (
    <div className="w-full max-w-md rounded-xl border border-line bg-surface p-6 sm:p-8">
      <div className="mb-6">
        <h1 className="text-xl font-semibold tracking-tight text-zinc-100">
          {mode === "signin" ? "Sign in to DryRun" : "Create your DryRun account"}
        </h1>
        <p className="mt-1.5 text-sm text-zinc-400">
          Run isolated tests, track graduated hints, and publish inspectable proof cards.
        </p>
      </div>

      <div
        role="tablist"
        aria-label="Authentication mode"
        className="mb-5 grid grid-cols-2 rounded-lg border border-line bg-canvas p-1"
      >
        <button
          type="button"
          role="tab"
          aria-selected={mode === "signin"}
          onClick={() => {
            setMode("signin");
            setErrorMessage(null);
            setConfirmationMessage(null);
          }}
          className={`min-h-[38px] rounded-md text-xs font-medium transition-colors ${
            mode === "signin"
              ? "bg-elevated text-zinc-100"
              : "text-zinc-400 hover:text-zinc-200"
          }`}
        >
          Sign In
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={mode === "signup"}
          onClick={() => {
            setMode("signup");
            setErrorMessage(null);
            setConfirmationMessage(null);
          }}
          className={`min-h-[38px] rounded-md text-xs font-medium transition-colors ${
            mode === "signup"
              ? "bg-elevated text-zinc-100"
              : "text-zinc-400 hover:text-zinc-200"
          }`}
        >
          Create Account
        </button>
      </div>

      {errorMessage ? (
        <div className="mb-4">
          <ErrorBanner
            title="Authentication error"
            message={errorMessage}
            onDismiss={() => setErrorMessage(null)}
          />
        </div>
      ) : null}

      {confirmationMessage ? (
        <div
          role="status"
          className="mb-4 flex items-start gap-3 rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-4 py-3 text-sm text-emerald-200"
        >
          <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" aria-hidden="true" />
          <p>{confirmationMessage}</p>
        </div>
      ) : null}

      <form onSubmit={handleEmailSubmit} className="space-y-4">
        <div>
          <label htmlFor="email" className="mb-1.5 block text-xs font-medium text-zinc-300">
            Email
          </label>
          <input
            id="email"
            name="email"
            type="email"
            required
            autoComplete="email"
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            placeholder="you@example.com"
            className="min-h-[42px] w-full rounded-md border border-line bg-canvas px-3 text-sm text-zinc-100 placeholder:text-zinc-500 focus:border-emerald-500/70"
          />
        </div>

        <div>
          <label htmlFor="password" className="mb-1.5 block text-xs font-medium text-zinc-300">
            Password
          </label>
          <input
            id="password"
            name="password"
            type="password"
            required
            minLength={8}
            autoComplete={mode === "signin" ? "current-password" : "new-password"}
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            placeholder="Minimum 8 characters"
            className="min-h-[42px] w-full rounded-md border border-line bg-canvas px-3 text-sm text-zinc-100 placeholder:text-zinc-500 focus:border-emerald-500/70"
          />
        </div>

        <button
          type="submit"
          disabled={isLoading}
          className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-md bg-emerald-500 px-4 text-sm font-semibold text-zinc-950 transition-colors hover:bg-emerald-400 disabled:cursor-not-allowed disabled:opacity-60"
        >
          {isLoading ? (
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
          ) : mode === "signin" ? (
            <LogIn className="h-4 w-4" aria-hidden="true" />
          ) : (
            <UserPlus className="h-4 w-4" aria-hidden="true" />
          )}
          {mode === "signin" ? "Sign In" : "Create Account"}
        </button>
      </form>

      <div className="my-5 flex items-center gap-3">
        <div className="h-px flex-1 bg-line" />
        <span className="font-mono text-[11px] uppercase tracking-wider text-zinc-500">or</span>
        <div className="h-px flex-1 bg-line" />
      </div>

      <button
        type="button"
        onClick={handleGoogleSignIn}
        disabled={isLoading}
        className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-md border border-line-strong bg-elevated px-4 text-sm font-medium text-zinc-100 transition-colors hover:border-zinc-500 hover:bg-zinc-800 disabled:cursor-not-allowed disabled:opacity-60"
      >
        <svg className="h-4 w-4" viewBox="0 0 24 24" aria-hidden="true">
          <path
            fill="#EA4335"
            d="M12 10.2v3.9h5.4c-.2 1.2-1.4 3.6-5.4 3.6-3.2 0-5.9-2.7-5.9-6s2.7-6 5.9-6c1.9 0 3.1.8 3.8 1.5l2.6-2.5C16.8 3.2 14.6 2.3 12 2.3 6.6 2.3 2.3 6.6 2.3 12s4.3 9.7 9.7 9.7c5.6 0 9.3-3.9 9.3-9.5 0-.6-.1-1.1-.2-1.6H12z"
          />
        </svg>
        Continue with Google
      </button>
    </div>
  );
}
