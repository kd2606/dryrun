const CONTROL_CHAR_REGEX = /[\u0000-\u001f\u007f]/;

/**
 * Validates post-auth redirect targets against open redirects.
 * Explicitly blocks protocol-relative URLs (//evil.com), backslashes (/\evil.com),
 * control characters, and embedded schemes.
 */
export function sanitizeNextPath(raw: string | null | undefined, fallback = "/proofs"): string {
  if (!raw || typeof raw !== "string") {
    return fallback;
  }

  const trimmed = raw.trim();
  if (!trimmed.startsWith("/")) {
    return fallback;
  }
  if (trimmed.startsWith("//") || trimmed.includes("\\")) {
    return fallback;
  }
  if (CONTROL_CHAR_REGEX.test(trimmed)) {
    return fallback;
  }

  const beforeQueryOrHash = trimmed.split(/[?#]/, 1)[0] ?? "";
  if (beforeQueryOrHash.includes(":")) {
    return fallback;
  }

  try {
    const parsed = new URL(trimmed, "https://dryrun.local");
    if (parsed.origin !== "https://dryrun.local") {
      return fallback;
    }
    if (!parsed.pathname.startsWith("/") || parsed.pathname.startsWith("//")) {
      return fallback;
    }
    return `${parsed.pathname}${parsed.search}${parsed.hash}`;
  } catch {
    return fallback;
  }
}
