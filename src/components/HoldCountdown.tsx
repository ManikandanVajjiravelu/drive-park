import { useEffect, useMemo, useRef, useState } from "react";
import {
  formatHoldClock,
  holdAriaText,
  holdRemainingMs,
  isHoldExpired,
  isHoldExpiringSoon,
  parseHoldExpiry,
} from "@/lib/hold";

export type HoldCountdownProps = {
  /** `payment_expires_at` from createBooking; null/undefined means no hold (free booking). */
  expiresAt: string | null | undefined;
  /** Called exactly once when the hold reaches zero. */
  onExpire?: () => void;
  className?: string;
  /** Right-hand caption; defaults to the payment-hold wording. */
  caption?: string;
  /** Note shown while the hold is live. */
  note?: string;
  /** Note shown once it expires. */
  expiredNote?: string;
};

type HoldPhase = "ok" | "warning" | "expired";

function phaseFor(remainingMs: number): HoldPhase {
  if (isHoldExpired(remainingMs)) return "expired";
  return isHoldExpiringSoon(remainingMs) ? "warning" : "ok";
}

/**
 * The booking page's 15-minute hold clock.
 *
 * Deliberately a leaf component: it owns its one-second state so the booking page only
 * re-renders when the hold actually expires, not sixty times a minute. The displayed
 * value is always re-derived from `expiresAt` and `Date.now()` — see src/lib/hold.ts.
 */
export function HoldCountdown({
  expiresAt,
  onExpire,
  className,
  caption,
  note,
  expiredNote,
}: HoldCountdownProps) {
  const expiresAtMs = useMemo(() => parseHoldExpiry(expiresAt), [expiresAt]);
  const [remainingMs, setRemainingMs] = useState(() => holdRemainingMs(expiresAtMs, Date.now()));
  const onExpireRef = useRef(onExpire);
  onExpireRef.current = onExpire;
  const firedRef = useRef(false);

  useEffect(() => {
    firedRef.current = false;
    if (expiresAtMs == null) {
      setRemainingMs(0);
      return;
    }

    const tick = () => {
      const next = holdRemainingMs(expiresAtMs, Date.now());
      // Functional update: React bails out when the value is unchanged, so an expired
      // hold stops re-rendering even though the interval keeps waking up.
      setRemainingMs((previous) => (previous === next ? previous : next));
    };

    tick();
    const timer = window.setInterval(tick, 1000);
    // Background tabs throttle timers, so catch up the moment we are visible again
    // instead of waiting for the (late) next tick.
    const onWake = () => {
      if (document.visibilityState === "visible") tick();
    };
    document.addEventListener("visibilitychange", onWake);
    window.addEventListener("focus", onWake);

    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onWake);
      window.removeEventListener("focus", onWake);
    };
  }, [expiresAtMs]);

  const phase = phaseFor(remainingMs);

  useEffect(() => {
    if (phase !== "expired" || firedRef.current || expiresAtMs == null) return;
    firedRef.current = true;
    onExpireRef.current?.();
  }, [phase, expiresAtMs]);

  // Announce the warning once and the expiry once; the per-second text stays aria-live=off.
  const [announcement, setAnnouncement] = useState("");
  useEffect(() => {
    if (phase === "expired") setAnnouncement("Hold expired. Re-check availability to book again.");
    else if (phase === "warning")
      setAnnouncement(
        holdAriaText(expiresAtMs == null ? 0 : holdRemainingMs(expiresAtMs, Date.now())),
      );
    else setAnnouncement("");
  }, [phase, expiresAtMs]);

  if (expiresAtMs == null) return null;

  const warning = phase === "warning";
  const expired = phase === "expired";
  const label = expired ? "Hold expired" : `Hold expires in ${formatHoldClock(remainingMs)}`;

  return (
    <div
      className={[
        "mt-2 rounded-xl border px-3 py-2 text-left",
        expired
          ? "border-destructive/40 bg-destructive/5"
          : warning
            ? "border-amber-500/50 bg-amber-500/10"
            : "border-border bg-muted/40",
        className ?? "",
      ].join(" ")}
    >
      <div className="flex items-baseline justify-between gap-2">
        <span
          role="timer"
          aria-live="off"
          className={`font-mono text-sm font-bold tabular-nums ${
            expired ? "text-destructive" : warning ? "text-amber-700 dark:text-amber-400" : ""
          }`}
        >
          {label}
        </span>
        <span className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
          {expired ? "Released" : (caption ?? "15 min hold")}
        </span>
      </div>
      <p className="mt-0.5 text-[11px] text-muted-foreground">
        {expired
          ? (expiredNote ??
            "The price is no longer held and the space may be taken. Re-check availability to book again.")
          : (note ?? "Price locked — re-checked by the server when you pay.")}
      </p>
      <p className="sr-only" role="status">
        {announcement}
      </p>
    </div>
  );
}
