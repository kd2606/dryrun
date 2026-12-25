import { NextResponse, type NextRequest } from "next/server";
import { getOptionalSiteUrl } from "@/lib/env";
import { sanitizeNextPath } from "@/lib/safe-redirect";
import { createSupabaseServerClient } from "@/lib/supabase/server";

const HOST_HEADER_PATTERN = /^[a-zA-Z0-9.-]+(?::\d+)?$/;

function resolveSafeRedirectOrigin(request: NextRequest): string {
  const configuredSiteUrl = getOptionalSiteUrl();
  const requestOrigin = new URL(request.url).origin;

  if (configuredSiteUrl) {
    const configuredUrl = new URL(configuredSiteUrl);
    const forwardedHost = request.headers.get("x-forwarded-host")?.split(",")[0]?.trim();
    if (
      forwardedHost &&
      HOST_HEADER_PATTERN.test(forwardedHost) &&
      forwardedHost.toLowerCase() === configuredUrl.host.toLowerCase()
    ) {
      return configuredUrl.origin;
    }
    return configuredUrl.origin;
  }

  // Without NEXT_PUBLIC_SITE_URL configured, stay pinned to the request origin
  // rather than trusting an arbitrary X-Forwarded-Host header.
  return requestOrigin;
}

export async function GET(request: NextRequest) {
  const url = new URL(request.url);
  const code = url.searchParams.get("code");
  const safeNext = sanitizeNextPath(url.searchParams.get("next"), "/proofs");
  const origin = resolveSafeRedirectOrigin(request);

  if (!code) {
    const loginUrl = new URL("/login", origin);
    loginUrl.searchParams.set("error", "missing_code");
    loginUrl.searchParams.set("next", safeNext);
    return NextResponse.redirect(loginUrl);
  }

  try {
    const supabase = await createSupabaseServerClient();
    const { error } = await supabase.auth.exchangeCodeForSession(code);
    if (error) {
      const loginUrl = new URL("/login", origin);
      loginUrl.searchParams.set("error", "auth_callback_failed");
      loginUrl.searchParams.set("next", safeNext);
      return NextResponse.redirect(loginUrl);
    }
  } catch {
    const loginUrl = new URL("/login", origin);
    loginUrl.searchParams.set("error", "auth_unavailable");
    loginUrl.searchParams.set("next", safeNext);
    return NextResponse.redirect(loginUrl);
  }

  return NextResponse.redirect(new URL(safeNext, origin));
}
