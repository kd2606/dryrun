import { DryRunApiClient } from "@dryrun/shared";
import { getApiUrl } from "@/lib/env";
import { getSupabaseClient } from "@/lib/supabase";

export async function getAccessToken(): Promise<string | null> {
  const supabase = getSupabaseClient();
  if (!supabase) {
    return null;
  }
  const {
    data: { session },
  } = await supabase.auth.getSession();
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
