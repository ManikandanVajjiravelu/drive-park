/**
 * Payment-hold maths for the checkout screen.
 *
 * No React and no timers live here on purpose: the only things worth testing are the
 * clamping of remaining time, the formatting and the expiry boundary. The server writes
 * `payment_expires_at` once (createBooking) and it is never recomputed on the client, so
 * the label can only drift by the UI's own ticking — never by trusting a counter.
 */

/** The last stretch of the hold, shown in the warning colour. */
export const HOLD_WARNING_MS = 2 * 60 * 1000;

/**
 * Parse the ISO timestamp the server returned. Anything unparseable means "no hold",
 * which is also what a free booking gets (`payment_expires_at` is null when the total is 0).
 */
export function parseHoldExpiry(iso: string | null | undefined): number | null {
  if (!iso) return null;
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? ms : null;
}

/**
 * Remaining hold time in milliseconds.
 *
 * Always `Math.max(0, expiresAt - now)`: derived from the absolute expiry on every read,
 * never a decrementing counter, so a throttled tab, a sleeping laptop or a paused
 * interval cannot make the clock lie.
 */
export function holdRemainingMs(expiresAtMs: number | null, nowMs: number): number {
  if (expiresAtMs == null) return 0;
  return Math.max(0, expiresAtMs - nowMs);
}

/** "09:59" under an hour, "1:05:00" beyond it (a hold is 15 min, but never assume). */
export function formatHoldClock(remainingMs: number): string {
  const totalSeconds = Math.max(0, Math.ceil(remainingMs / 1000));
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  const pad = (value: number) => String(value).padStart(2, "0");
  return hours > 0 ? `${hours}:${pad(minutes)}:${pad(seconds)}` : `${pad(minutes)}:${pad(seconds)}`;
}

/** True only while the hold is still alive and inside the warning window. */
export function isHoldExpiringSoon(remainingMs: number): boolean {
  return remainingMs > 0 && remainingMs <= HOLD_WARNING_MS;
}

export function isHoldExpired(remainingMs: number): boolean {
  return remainingMs <= 0;
}

/** Spoken once when the warning starts and once at expiry — never every second. */
export function holdAriaText(remainingMs: number): string {
  const totalSeconds = Math.max(0, Math.ceil(remainingMs / 1000));
  if (totalSeconds <= 0) return "Hold expired.";
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  if (minutes === 0) return `Hold expires in ${seconds} second${seconds === 1 ? "" : "s"}.`;
  const minutePart = `${minutes} minute${minutes === 1 ? "" : "s"}`;
  return seconds > 0
    ? `Hold expires in ${minutePart} and ${seconds} seconds.`
    : `Hold expires in ${minutePart}.`;
}
