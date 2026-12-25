"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { LogOut, Menu, Terminal, X } from "lucide-react";
import { getOptionalSupabasePublicConfig } from "@/lib/env";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";

interface NavbarProps {
  initialUserEmail: string | null;
}

const NAV_LINKS = [
  { href: "/arena/retry-duplicate-registration", label: "Arena", prefix: "/arena" },
  { href: "/drills/spot-sql-join-inflation", label: "Drills", prefix: "/drills" },
  { href: "/proofs", label: "Proofs", prefix: "/proofs" },
  { href: "/#android-app", label: "Android App", prefix: "/#android-app" },
] as const;

export function Navbar({ initialUserEmail }: NavbarProps) {
  const pathname = usePathname();
  const router = useRouter();
  const [userEmail, setUserEmail] = useState<string | null>(initialUserEmail);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  useEffect(() => {
    setUserEmail(initialUserEmail);
  }, [initialUserEmail]);

  useEffect(() => {
    if (!getOptionalSupabasePublicConfig()) {
      return;
    }
    const supabase = createSupabaseBrowserClient();
    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event, session) => {
      setUserEmail(session?.user?.email ?? null);
    });
    return () => {
      subscription.unsubscribe();
    };
  }, []);

  useEffect(() => {
    setMobileOpen(false);
  }, [pathname]);

  useEffect(() => {
    if (!mobileOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setMobileOpen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [mobileOpen]);

  const handleSignOut = async () => {
    if (signingOut) return;
    setSigningOut(true);
    setAuthError(null);
    try {
      const supabase = createSupabaseBrowserClient();
      const { error } = await supabase.auth.signOut();
      if (error) {
        setAuthError(error.message);
        return;
      }
      setUserEmail(null);
      setMobileOpen(false);
      router.push("/");
      router.refresh();
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : "Failed to sign out.");
    } finally {
      setSigningOut(false);
    }
  };

  return (
    <header className="sticky top-0 z-40 border-b border-line bg-surface">
      <div className="mx-auto flex h-14 max-w-7xl items-center justify-between px-4 sm:px-6">
        <div className="flex items-center gap-6">
          <Link
            href="/"
            className="flex items-center gap-2 text-sm font-semibold tracking-tight text-zinc-100 transition-colors hover:text-emerald-300"
          >
            <span className="flex h-7 w-7 items-center justify-center rounded-md border border-emerald-500/40 bg-emerald-500/10 text-emerald-400">
              <Terminal className="h-4 w-4" aria-hidden="true" />
            </span>
            <span>DryRun</span>
          </Link>

          <nav aria-label="Primary navigation" className="hidden items-center gap-1 md:flex">
            {NAV_LINKS.map((link) => {
              const active =
                !link.prefix.includes("#") &&
                (pathname === link.href || pathname.startsWith(`${link.prefix}/`));
              return (
                <Link
                  key={link.prefix}
                  href={link.href}
                  className={`rounded-md px-3 py-1.5 text-sm transition-colors ${
                    active
                      ? "bg-elevated font-medium text-zinc-100"
                      : "text-zinc-400 hover:bg-elevated/60 hover:text-zinc-100"
                  }`}
                >
                  {link.label}
                </Link>
              );
            })}
          </nav>
        </div>

        <div className="hidden items-center gap-3 md:flex">
          {userEmail ? (
            <>
              <span
                className="max-w-[200px] truncate rounded border border-line bg-canvas px-2.5 py-1 font-mono text-xs text-zinc-300"
                title={userEmail}
              >
                {userEmail}
              </span>
              <button
                type="button"
                onClick={handleSignOut}
                disabled={signingOut}
                className="inline-flex items-center gap-1.5 rounded-md border border-line bg-elevated px-3 py-1.5 text-xs font-medium text-zinc-200 transition-colors hover:border-line-strong hover:text-white disabled:cursor-not-allowed disabled:opacity-60"
              >
                <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
                {signingOut ? "Signing out..." : "Sign out"}
              </button>
            </>
          ) : (
            <Link
              href={`/login?next=${encodeURIComponent(pathname || "/")}`}
              className="inline-flex items-center rounded-md border border-line-strong bg-elevated px-3.5 py-1.5 text-xs font-medium text-zinc-100 transition-colors hover:border-emerald-500/60 hover:text-emerald-200"
            >
              Sign In
            </Link>
          )}
        </div>

        <button
          type="button"
          onClick={() => setMobileOpen((prev) => !prev)}
          aria-expanded={mobileOpen}
          aria-controls="mobile-nav-drawer"
          aria-label={mobileOpen ? "Close navigation menu" : "Open navigation menu"}
          className="inline-flex h-10 w-10 items-center justify-center rounded-md border border-line bg-elevated text-zinc-200 md:hidden"
        >
          {mobileOpen ? (
            <X className="h-5 w-5" aria-hidden="true" />
          ) : (
            <Menu className="h-5 w-5" aria-hidden="true" />
          )}
        </button>
      </div>

      {authError ? (
        <div
          role="alert"
          className="border-t border-rose-500/30 bg-rose-500/10 px-4 py-2 text-center text-xs text-rose-200"
        >
          {authError}
        </div>
      ) : null}

      {mobileOpen ? (
        <div
          id="mobile-nav-drawer"
          className="border-t border-line bg-surface px-4 pb-4 pt-3 md:hidden"
        >
          <nav aria-label="Mobile navigation" className="flex flex-col gap-1">
            {NAV_LINKS.map((link) => {
              const active =
                !link.prefix.includes("#") &&
                (pathname === link.href || pathname.startsWith(`${link.prefix}/`));
              return (
                <Link
                  key={link.prefix}
                  href={link.href}
                  className={`flex min-h-[44px] items-center rounded-md px-3 text-sm transition-colors ${
                    active
                      ? "bg-elevated font-medium text-zinc-100"
                      : "text-zinc-300 hover:bg-elevated/60"
                  }`}
                >
                  {link.label}
                </Link>
              );
            })}
          </nav>

          <div className="mt-3 border-t border-line pt-3">
            {userEmail ? (
              <div className="space-y-2">
                <p className="truncate font-mono text-xs text-zinc-400" title={userEmail}>
                  {userEmail}
                </p>
                <button
                  type="button"
                  onClick={handleSignOut}
                  disabled={signingOut}
                  className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-md border border-line bg-elevated text-sm font-medium text-zinc-100 disabled:opacity-60"
                >
                  <LogOut className="h-4 w-4" aria-hidden="true" />
                  {signingOut ? "Signing out..." : "Sign out"}
                </button>
              </div>
            ) : (
              <Link
                href={`/login?next=${encodeURIComponent(pathname || "/")}`}
                className="flex min-h-[44px] w-full items-center justify-center rounded-md border border-emerald-500/50 bg-emerald-500/15 text-sm font-medium text-emerald-200"
              >
                Sign In
              </Link>
            )}
          </div>
        </div>
      ) : null}
    </header>
  );
}
