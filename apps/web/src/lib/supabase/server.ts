import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";
import { getOptionalSupabasePublicConfig, getSupabasePublicConfig } from "@/lib/env";

export async function createSupabaseServerClient() {
  const { url, anonKey } = getSupabasePublicConfig();
  const cookieStore = await cookies();

  return createServerClient(url, anonKey, {
    cookies: {
      getAll() {
        return cookieStore.getAll();
      },
      setAll(cookiesToSet) {
        try {
          for (const { name, value, options } of cookiesToSet) {
            cookieStore.set(name, value, options);
          }
        } catch {
          // Server Components cannot mutate cookies; middleware refreshes sessions.
        }
      },
    },
  });
}

export async function getOptionalServerSession() {
  const config = getOptionalSupabasePublicConfig();
  if (!config) {
    return { configured: false as const, user: null, accessToken: null };
  }
  const cookieStore = await cookies();
  const supabase = createServerClient(config.url, config.anonKey, {
    cookies: {
      getAll() {
        return cookieStore.getAll();
      },
      setAll() {
        // Read-only inside Server Components.
      },
    },
  });

  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return { configured: true as const, user: null, accessToken: null };
  }

  const {
    data: { session },
  } = await supabase.auth.getSession();

  return {
    configured: true as const,
    user,
    accessToken: session?.access_token ?? null,
  };
}
