/**
 * Presence, never values.
 *
 * /api/public/health is unauthenticated, so it may say whether a server variable is
 * set but must never echo it — not even a prefix. The list below is every variable the
 * server actually reads (see client.server.ts, auth-middleware.ts, payments.server.ts,
 * send-email.ts, scan-pass.server.ts).
 */

export const REQUIRED_SERVER_ENV = [
  "SUPABASE_URL",
  "SUPABASE_PUBLISHABLE_KEY",
  "SUPABASE_SERVICE_ROLE_KEY",
  "RAZORPAY_KEY_ID",
  "RAZORPAY_KEY_SECRET",
  "RAZORPAY_WEBHOOK_SECRET",
  "RESEND_API_KEY",
  "SCAN_TOKEN_SECRET",
  "HEALTH_TOKEN",
] as const;

export type RequiredServerEnv = (typeof REQUIRED_SERVER_ENV)[number];

export function envPresence(
  env: Record<string, string | undefined>,
): Record<RequiredServerEnv, boolean> {
  const presence = {} as Record<RequiredServerEnv, boolean>;
  for (const key of REQUIRED_SERVER_ENV) {
    const value = env[key];
    presence[key] = typeof value === "string" && value.trim().length > 0;
  }
  return presence;
}

/**
 * Compare a caller-supplied token with the configured one without exiting early on a
 * mismatched character. Both sides are trimmed; an empty side is always false; a length
 * mismatch is the only early exit. JavaScript cannot promise true constant time, but
 * the content loop always walks the whole string.
 */
export function tokenMatches(
  provided: string | null | undefined,
  expected: string | null | undefined,
): boolean {
  if (typeof provided !== "string" || typeof expected !== "string") return false;
  const a = provided.trim();
  const b = expected.trim();
  if (a.length === 0 || b.length === 0) return false;
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < b.length; i += 1) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}
