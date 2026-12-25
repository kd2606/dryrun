import { z } from "zod";

const HttpUrlSchema = z
  .string()
  .min(1)
  .url()
  .refine(
    (value) => value.startsWith("http://") || value.startsWith("https://"),
    "Must start with http:// or https://"
  )
  .transform((value) => value.replace(/\/+$/, ""));

export function getApiUrl(): string {
  const result = HttpUrlSchema.safeParse(process.env.EXPO_PUBLIC_API_URL);
  if (!result.success) {
    throw new Error(
      "Missing or invalid EXPO_PUBLIC_API_URL. Copy apps/mobile/.env.example to apps/mobile/.env."
    );
  }
  return result.data;
}

export function getOptionalApiUrl(): string | null {
  const result = HttpUrlSchema.safeParse(process.env.EXPO_PUBLIC_API_URL);
  return result.success ? result.data : null;
}

export function getSupabasePublicConfig(): { url: string; anonKey: string } {
  const urlResult = HttpUrlSchema.safeParse(process.env.EXPO_PUBLIC_SUPABASE_URL);
  const keyResult = z.string().min(1).safeParse(process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY);
  if (!urlResult.success || !keyResult.success) {
    const missing: string[] = [];
    if (!urlResult.success) missing.push("EXPO_PUBLIC_SUPABASE_URL");
    if (!keyResult.success) missing.push("EXPO_PUBLIC_SUPABASE_ANON_KEY");
    throw new Error(
      `Missing or invalid mobile Supabase config: ${missing.join(", ")}.`
    );
  }
  return { url: urlResult.data, anonKey: keyResult.data };
}

export function getOptionalSupabasePublicConfig(): { url: string; anonKey: string } | null {
  const urlResult = HttpUrlSchema.safeParse(process.env.EXPO_PUBLIC_SUPABASE_URL);
  const keyResult = z.string().min(1).safeParse(process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY);
  if (!urlResult.success || !keyResult.success) {
    return null;
  }
  return { url: urlResult.data, anonKey: keyResult.data };
}

export function getWebUrl(): string {
  const result = HttpUrlSchema.safeParse(process.env.EXPO_PUBLIC_WEB_URL);
  if (!result.success) {
    throw new Error(
      "Missing or invalid EXPO_PUBLIC_WEB_URL. Copy apps/mobile/.env.example to apps/mobile/.env."
    );
  }
  return result.data;
}

export function getOptionalWebUrl(): string | null {
  const result = HttpUrlSchema.safeParse(process.env.EXPO_PUBLIC_WEB_URL);
  return result.success ? result.data : null;
}
