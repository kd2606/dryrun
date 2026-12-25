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

const PublicEnvSchema = z.object({
  NEXT_PUBLIC_API_URL: HttpUrlSchema,
  NEXT_PUBLIC_SUPABASE_URL: HttpUrlSchema,
  NEXT_PUBLIC_SUPABASE_ANON_KEY: z.string().min(1, "Must be non-empty"),
  NEXT_PUBLIC_SITE_URL: HttpUrlSchema,
});

export type PublicEnv = z.infer<typeof PublicEnvSchema>;

function formatIssues(error: z.ZodError): string {
  return error.issues
    .map((issue) => `${issue.path.join(".") || "env"}: ${issue.message}`)
    .join("; ");
}

/**
 * Reads NEXT_PUBLIC_* statically so Next.js inlines them into browser bundles.
 */
function readRawPublicEnv() {
  return {
    NEXT_PUBLIC_API_URL: process.env.NEXT_PUBLIC_API_URL,
    NEXT_PUBLIC_SUPABASE_URL: process.env.NEXT_PUBLIC_SUPABASE_URL,
    NEXT_PUBLIC_SUPABASE_ANON_KEY: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
    NEXT_PUBLIC_SITE_URL: process.env.NEXT_PUBLIC_SITE_URL,
  };
}

export function getPublicEnv(): PublicEnv {
  const result = PublicEnvSchema.safeParse(readRawPublicEnv());
  if (!result.success) {
    throw new Error(
      `Invalid or missing public environment variables (${formatIssues(result.error)}). ` +
        "Copy apps/web/.env.example to apps/web/.env.local and fill in real values."
    );
  }
  return result.data;
}

export function getApiUrl(): string {
  const result = HttpUrlSchema.safeParse(process.env.NEXT_PUBLIC_API_URL);
  if (!result.success) {
    throw new Error(
      `Invalid or missing NEXT_PUBLIC_API_URL (${formatIssues(result.error)}).`
    );
  }
  return result.data;
}

export function getOptionalApiUrl(): string | null {
  const result = HttpUrlSchema.safeParse(process.env.NEXT_PUBLIC_API_URL);
  return result.success ? result.data : null;
}

export function getSupabasePublicConfig(): { url: string; anonKey: string } {
  const urlResult = HttpUrlSchema.safeParse(process.env.NEXT_PUBLIC_SUPABASE_URL);
  const keyResult = z.string().min(1).safeParse(process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY);
  if (!urlResult.success || !keyResult.success) {
    const missing: string[] = [];
    if (!urlResult.success) missing.push("NEXT_PUBLIC_SUPABASE_URL");
    if (!keyResult.success) missing.push("NEXT_PUBLIC_SUPABASE_ANON_KEY");
    throw new Error(
      `Missing or invalid Supabase environment variable(s): ${missing.join(", ")}.`
    );
  }
  return { url: urlResult.data, anonKey: keyResult.data };
}

export function getOptionalSupabasePublicConfig(): { url: string; anonKey: string } | null {
  const urlResult = HttpUrlSchema.safeParse(process.env.NEXT_PUBLIC_SUPABASE_URL);
  const keyResult = z.string().min(1).safeParse(process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY);
  if (!urlResult.success || !keyResult.success) {
    return null;
  }
  return { url: urlResult.data, anonKey: keyResult.data };
}

export function getSiteUrl(): string {
  const result = HttpUrlSchema.safeParse(process.env.NEXT_PUBLIC_SITE_URL);
  if (!result.success) {
    throw new Error(
      `Invalid or missing NEXT_PUBLIC_SITE_URL (${formatIssues(result.error)}).`
    );
  }
  return result.data;
}

export function getOptionalSiteUrl(): string | null {
  const result = HttpUrlSchema.safeParse(process.env.NEXT_PUBLIC_SITE_URL);
  return result.success ? result.data : null;
}

const HttpsUrlSchema = z
  .string()
  .url()
  .refine((value) => value.startsWith("https://"), "Must start with https://");

export function getOptionalAndroidApkConfig(): {
  url: string | null;
  version: string | null;
} {
  const rawUrl = process.env.NEXT_PUBLIC_ANDROID_APK_URL?.trim() ?? "";
  const urlResult = HttpsUrlSchema.safeParse(rawUrl);

  const rawVersion = process.env.NEXT_PUBLIC_ANDROID_APK_VERSION?.trim() ?? "";
  const version =
    rawVersion.length > 0 && rawVersion.length <= 32 ? rawVersion : null;

  return {
    url: rawUrl.length > 0 && urlResult.success ? urlResult.data : null,
    version,
  };
}
