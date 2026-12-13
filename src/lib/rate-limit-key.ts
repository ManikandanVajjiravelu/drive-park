/**
 * Which bucket a caller's request counts against.
 *
 * A signed-in caller is identified by their user id, so the same person keeps one
 * bucket when their network changes. Guests fall back to the transport IP, which is
 * the best identity available without a session.
 *
 * The `user:` and `ip:` prefixes keep the two namespaces disjoint, so a user whose id
 * happens to read "vip" never shares a bucket with a guest at IP "vip".
 */

export type CallerIdentity = {
  /** Verified user id, when a session token resolved. Null or absent for guests. */
  userId?: string | null;
  /** `cf-connecting-ip`, the real client IP behind Cloudflare. */
  cfConnectingIp?: string | null;
  /** Raw `x-forwarded-for`, which may be a comma-separated proxy chain. */
  xForwardedFor?: string | null;
};

/** The single shared bucket used only when nothing at all identifies the caller. */
export const GUEST_UNKNOWN = "unknown";

function clean(value: string | null | undefined): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

/**
 * First hop of `x-forwarded-for` — the closest thing to the originating client.
 * Later hops are proxies, so they would merge unrelated callers into one bucket.
 */
function firstForwardedHop(xForwardedFor: string | null | undefined): string | null {
  const raw = clean(xForwardedFor);
  if (!raw) return null;
  return clean(raw.split(",")[0]);
}

export function callerRateLimitKey(identity: CallerIdentity): string {
  const userId = clean(identity?.userId);
  if (userId) return `user:${userId}`;

  const ip = clean(identity?.cfConnectingIp) ?? firstForwardedHop(identity?.xForwardedFor);
  if (ip) return `ip:${ip}`;

  return GUEST_UNKNOWN;
}
