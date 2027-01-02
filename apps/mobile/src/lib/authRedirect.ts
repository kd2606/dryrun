import * as AuthSession from "expo-auth-session";
import * as SecureStore from "expo-secure-store";
import { getSupabaseClient } from "@/lib/supabase";

const destinationKey = "dryrun.auth.destination";

export function destination(value?: string | null) {
  if (typeof value !== "string") return "/" as const;
  if (value === "/proofs" || value === "/viva") return value;
  if (value && /^\/drill\/[a-z0-9-]+$/.test(value)) return value as `/drill/${string}`;
  return "/" as const;
}

export async function prepareRedirect(returnTo?: string) {
  await SecureStore.setItemAsync(destinationKey, destination(returnTo));
  return AuthSession.makeRedirectUri({ scheme: "dryrun", path: "auth/callback" });
}

async function exchange(code: string) {
  const client = getSupabaseClient();
  if (!client) throw new Error("Sign-in unavailable");
  const target = destination(await SecureStore.getItemAsync(destinationKey));
  const { data, error } = await client.auth.exchangeCodeForSession(code);
  if (error || !data.session) throw new Error("Sign-in failed");
  await SecureStore.deleteItemAsync(destinationKey).catch(() => {});
  return target;
}

// Expo Router and the browser completion can observe the same single-use code.
let last: { code: string; result: ReturnType<typeof exchange> } | undefined;
export function finishRedirect(code: string) {
  if (last?.code !== code) {
    last = { code, result: exchange(code) };
    const current = last;
    const expire = () => setTimeout(() => {
      if (last === current) last = undefined;
    }, 30000);
    void current.result.then(expire, expire);
  }
  return last.result;
}
