import { DryRunApiClient, DryRunApiError } from "@dryrun/shared";
import { getApiUrl } from "@/lib/env";
import { getSupabaseClient } from "@/lib/supabase";

export async function getAccessToken(): Promise<string | null> {
  const supabase = getSupabaseClient();
  if (!supabase) {
    return null;
  }
  const {
    data: { session },
    error,
  } = await supabase.auth.getSession();
  if (error && (error.status === 0 || error.name === "AuthRetryableFetchError")) {
    throw error;
  }
  return session?.access_token ?? null;
}

export function createMobileApiClient(): DryRunApiClient {
  const baseUrl = getApiUrl();
  return new DryRunApiClient({
    baseUrl,
    getAccessToken,
    timeoutMs: 15_000,
  });
}

export function requestError(error: unknown) {
  if (error instanceof DryRunApiError) {
    if (error.status === 401) {
      return { code: "SESSION_EXPIRED", message: "Your session expired. Sign in again to continue." };
    }
    if (error.category === "network") {
      return { code: error.code, message: "Unable to connect. Check your internet connection and retry." };
    }
    if (error.category === "timeout") {
      return { code: error.code, message: "The server took too long to respond. Please retry." };
    }
    return { code: error.code, message: error.message };
  }
  return { message: "Unable to complete the request. Please try again." };
}
