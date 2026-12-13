/**
 * Cookie serialisation for responses we build by hand.
 *
 * `setCookie` from `@tanstack/react-start/server` writes into the framework's response
 * context; a hand-built `Response` may not receive those headers. On an auth callback
 * that means losing the session, so the cookies are serialised and attached explicitly.
 *
 * Values arrive already encoded by `@supabase/ssr` (often `base64-…`), so they must be
 * emitted verbatim — re-encoding here would double-encode them.
 */

export type CookieSerializeOptions = {
  path?: string;
  domain?: string;
  maxAge?: number;
  expires?: Date;
  httpOnly?: boolean;
  secure?: boolean;
  sameSite?: boolean | "lax" | "strict" | "none";
};

export function serializeCookie(
  name: string,
  value: string,
  options: CookieSerializeOptions = {},
): string {
  const parts: string[] = [`${name}=${value}`];

  parts.push(`Path=${options.path ?? "/"}`);
  if (options.domain) parts.push(`Domain=${options.domain}`);
  if (typeof options.maxAge === "number" && Number.isFinite(options.maxAge)) {
    parts.push(`Max-Age=${Math.floor(options.maxAge)}`);
  }
  if (options.expires instanceof Date) parts.push(`Expires=${options.expires.toUTCString()}`);
  if (options.httpOnly) parts.push("HttpOnly");
  if (options.secure) parts.push("Secure");
  if (options.sameSite) {
    const sameSite =
      options.sameSite === true
        ? "Strict"
        : options.sameSite.charAt(0).toUpperCase() + options.sameSite.slice(1);
    parts.push(`SameSite=${sameSite}`);
  }

  return parts.join("; ");
}
