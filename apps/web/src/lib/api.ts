import { DryRunApiClient } from "@dryrun/shared";
import { getApiUrl, getOptionalApiUrl } from "@/lib/env";

export function createServerApiClient(accessToken?: string | null): DryRunApiClient {
  const baseUrl = getApiUrl();
  return new DryRunApiClient({
    baseUrl,
    getAccessToken: accessToken ? () => accessToken : undefined,
    fetchImpl: (input, init) => fetch(input, { ...init, cache: "no-store" }),
    timeoutMs: 12_000,
  });
}

export function createOptionalServerApiClient(): DryRunApiClient | null {
  const baseUrl = getOptionalApiUrl();
  if (!baseUrl) {
    return null;
  }
  return new DryRunApiClient({
    baseUrl,
    fetchImpl: (input, init) => fetch(input, { ...init, cache: "no-store" }),
    timeoutMs: 8_000,
  });
}

export function createBrowserApiClient(
  getAccessToken: () => Promise<string | null> | string | null
): DryRunApiClient {
  const baseUrl = getApiUrl();
  return new DryRunApiClient({
    baseUrl,
    getAccessToken,
    timeoutMs: 20_000,
  });
}
