/**
 * Response security headers for the Cloudflare Worker entry.
 *
 * The CSP is deliberately REPORT-ONLY for now: it tells us which origins the app really
 * needs while nothing is blocked. The enforcing headers and the /scan/* privacy headers
 * take effect immediately.
 */

export const HSTS_VALUE = "max-age=31536000; includeSubDomains";

/** Every origin here must be justified by code that loads it (see callers in reports). */
export const REPORT_ONLY_CSP = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline' https://maps.googleapis.com https://maps.gstatic.com https://checkout.razorpay.com",
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "font-src 'self' data: https://fonts.gstatic.com",
  "img-src 'self' data: blob: https://*.supabase.co https://*.googleapis.com https://*.gstatic.com https://*.razorpay.com",
  "connect-src 'self' https://*.supabase.co wss://*.supabase.co https://*.googleapis.com https://api.razorpay.com https://lumberjack.razorpay.com",
  "frame-src https://*.razorpay.com https://api.razorpay.com",
  "worker-src 'self' blob:",
  "base-uri 'self'",
  "form-action 'self'",
  "object-src 'none'",
  "frame-ancestors 'none'",
].join("; ");

/** The token page is the only route with the stricter, enforcing pair. */
export function isScanPath(pathname: string): boolean {
  return pathname.startsWith("/scan/");
}

/**
 * Pure and deterministic: the same inputs always produce the same keys in the same order.
 */
export function buildSecurityHeaders(
  pathname: string,
  isHttps: boolean,
): Record<string, string> {
  const headers: Record<string, string> = {
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "strict-origin-when-cross-origin",
    "Permissions-Policy": "camera=(), microphone=(), geolocation=(self)",
    "Content-Security-Policy-Report-Only": REPORT_ONLY_CSP,
  };

  if (isHttps) headers["Strict-Transport-Security"] = HSTS_VALUE;

  if (isScanPath(pathname)) {
    headers["Cache-Control"] = "no-store";
    headers["Referrer-Policy"] = "no-referrer";
  }

  return headers;
}

const NULL_BODY_STATUSES = new Set([101, 204, 205, 304]);

/**
 * Apply the headers to a handler Response without consuming or buffering its body.
 *
 * Existing headers are kept; ours override only the names we set, and `Set-Cookie` is
 * never touched (it is copied back verbatim, one entry per value, so chunked session
 * cookies are not merged into a single comma-joined header).
 */
export function applySecurityHeaders(
  response: Response,
  pathname: string,
  isHttps: boolean,
): Response {
  const headers = new Headers();
  const withGetSetCookie = response.headers as Headers & {
    getSetCookie?: () => string[];
  };
  const setCookies =
    typeof withGetSetCookie.getSetCookie === "function" ? withGetSetCookie.getSetCookie() : [];
  const fallbackSetCookie =
    setCookies.length === 0 ? response.headers.get("set-cookie") : null;

  response.headers.forEach((value, key) => {
    if (key.toLowerCase() === "set-cookie") return;
    headers.append(key, value);
  });
  for (const cookie of setCookies) headers.append("Set-Cookie", cookie);
  if (fallbackSetCookie) headers.append("Set-Cookie", fallbackSetCookie);

  for (const [name, value] of Object.entries(buildSecurityHeaders(pathname, isHttps))) {
    headers.set(name, value);
  }

  const body = NULL_BODY_STATUSES.has(response.status) ? null : response.body;
  return new Response(body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}
