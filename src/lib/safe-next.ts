/**
 * Validator for the `next` parameter we hand to `/auth`.
 *
 * The only acceptable value is a same-origin absolute path. Anything that could leave
 * this origin — a scheme, a protocol-relative `//host`, or a backslash that a browser
 * might normalise into a slash — is rejected. The input is decoded exactly once, which
 * is the number of times the browser will decode it on navigation, so `%2F%2Fhost`
 * cannot slip through as "not looking like" a URL.
 */

const MAX_LENGTH = 2048;

/** NUL and friends, plus backslash — `/\host` and `\\host` are browser-readable as `//host`. */
const CONTROL_OR_BACKSLASH = /[\u0000-\u001f\u007f\\]/;

/** Only meaningful at position 0, where we require a slash; kept as belt and braces. */
const SCHEME_AT_START = /^[a-zA-Z][a-zA-Z0-9+.-]*:/;

export function safeNextPath(raw: string | null | undefined): string | null {
  if (typeof raw !== "string" || raw.length === 0 || raw.length > MAX_LENGTH) return null;
  if (CONTROL_OR_BACKSLASH.test(raw)) return null;
  if (!raw.startsWith("/") || raw.startsWith("//")) return null;

  let decoded: string;
  try {
    decoded = decodeURIComponent(raw);
  } catch {
    // A malformed %-escape is not a path we understand.
    return null;
  }

  if (CONTROL_OR_BACKSLASH.test(decoded)) return null;
  if (!decoded.startsWith("/") || decoded.startsWith("//")) return null;
  if (SCHEME_AT_START.test(decoded)) return null;

  return raw;
}

/**
 * The origin to hand Supabase as the OAuth redirect base. Production lives at
 * https://usop.in; a visitor who arrived on www would otherwise send a redirect_uri
 * Supabase does not allowlist, and the host-only PKCE cookies would not match the
 * callback host.
 */
export function canonicalAuthOrigin(origin: string): string {
  if (origin === "https://www.usop.in" || origin === "http://www.usop.in") return "https://usop.in";
  return origin;
}

/** `/auth?error=<code>` with the validated path to return to, when there is one. */
export function authErrorUrl(error: string, next?: string | null): string {
  const safe = safeNextPath(next);
  const params = new URLSearchParams();
  params.set("error", error);
  if (safe) params.set("next", safe);
  return `/auth?${params.toString()}`;
}
