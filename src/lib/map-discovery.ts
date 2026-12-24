import type { Reservation, Slot } from "@/lib/queries";

/* ------------------------------------------------------------ date / duration */

export type MapRate = "hourly" | "daily" | "monthly";

const MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
] as const;

/** The local `datetime-local` value for an instant (`YYYY-MM-DDTHH:mm`). */
export function localInput(ms: number): string {
  const date = new Date(ms - new Date().getTimezoneOffset() * 60000);
  return date.toISOString().slice(0, 16);
}

/**
 * Parse a local `datetime-local` value strictly (no timezone coercion). Returns null for
 * malformed values and for impossible dates such as 2026-02-31, so URL parsing and the
 * date summary can never drift from the arrival input.
 */
export function parseLocalInput(value: string | null | undefined): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(value ?? "");
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const date = new Date(year, month - 1, day, hour, minute);
  if (
    date.getFullYear() !== year ||
    date.getMonth() !== month - 1 ||
    date.getDate() !== day ||
    date.getHours() !== hour ||
    date.getMinutes() !== minute
  ) {
    return null;
  }
  return date;
}

/** "2 hrs", "1 day", "0.5 hrs", "3 months". */
export function formatDurationLabel(length: number, rate: MapRate): string {
  const unit = rate === "hourly" ? "hr" : rate === "daily" ? "day" : "month";
  const rounded = Number.isFinite(length) ? Math.round(length * 100) / 100 : Number.NaN;
  if (!Number.isFinite(rounded) || rounded <= 0) return rate === "hourly" ? "2 hrs" : `1 ${unit}`;
  return `${rounded} ${rounded === 1 ? unit : `${unit}s`}`;
}

/** The short date/time shown next to the calendar icon, e.g. "Today, 10:15 AM". */
export function formatArriveSummary(
  arrive: string,
  now: number | Date = Date.now(),
): { dayLabel: string; timeLabel: string } | null {
  const date = parseLocalInput(arrive);
  if (!date) return null;
  const today = now instanceof Date ? now : new Date(now);
  const startOfToday = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  const startOfDay = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  const dayDiff = Math.round((startOfDay.getTime() - startOfToday.getTime()) / 86_400_000);
  const dayLabel =
    dayDiff === 0
      ? "Today"
      : dayDiff === 1
        ? "Tomorrow"
        : dayDiff === -1
          ? "Yesterday"
          : `${date.getDate()} ${MONTHS[date.getMonth()]}`;
  const hours = date.getHours();
  const h12 = hours % 12 === 0 ? 12 : hours % 12;
  const minutes = String(date.getMinutes()).padStart(2, "0");
  return { dayLabel, timeLabel: `${h12}:${minutes} ${hours < 12 ? "AM" : "PM"}` };
}

/** One-line summary: "Today, 10:15 AM · 2 hrs" (fallback when the date is invalid). */
export function formatDateSummary(
  arrive: string,
  length: number,
  rate: MapRate,
  now: number | Date = Date.now(),
): string {
  const summary = formatArriveSummary(arrive, now);
  const duration = formatDurationLabel(length, rate);
  return summary
    ? `${summary.dayLabel}, ${summary.timeLabel} · ${duration}`
    : `Choose date & time · ${duration}`;
}

/* ------------------------------------------------------------- slot labels */

export function vehicleTypeLabel(vehicleType: Slot["vehicle_type"]): string {
  if (vehicleType === "bike") return "Bike";
  if (vehicleType === "both") return "Car & bike";
  return "Car";
}

/**
 * "You booked here 3 days ago" only when the signed-in driver's own reservations prove it:
 * a non-cancelled booking for this slot with a parseable `created_at` (the moment the
 * booking was made — never inferred from a future stay). Returns null otherwise, so the
 * sheet omits the line instead of inventing a booking history.
 */
export function recentBookingLabelFor(
  reservations: readonly Reservation[] | null | undefined,
  slotId: string | null | undefined,
  now: number = Date.now(),
): string | null {
  if (!slotId || !reservations || reservations.length === 0) return null;
  let latest: { createdAt: number } | null = null;
  for (const reservation of reservations) {
    if (reservation.slot_id !== slotId || reservation.status === "cancelled") continue;
    const createdAt = reservation.created_at ? Date.parse(reservation.created_at) : Number.NaN;
    if (!Number.isFinite(createdAt) || createdAt > now) continue;
    if (!latest || createdAt > latest.createdAt) latest = { createdAt };
  }
  if (!latest) return null;
  const days = Math.floor((now - latest.createdAt) / 86_400_000);
  if (days <= 0) return "You booked here today";
  if (days === 1) return "You booked here yesterday";
  return `You booked here ${days} days ago`;
}

/* ------------------------------------------------------------------ walking */

/**
 * The short walk ETA for the Directions link, parsed from the existing walk label
 * ("~400m - about 5 min walk to Phoenix Mall" → "~5 min walk"). Labels for distances past
 * the walking range ("~1.5 km to …") have no minutes, and /park passes walk = null, so both
 * return null → plain "Directions". This is walking time, never driving time, and no
 * routing API or new data is involved.
 */
export function walkEtaFromWalkLabel(walk: string | null | undefined): string | null {
  if (!walk) return null;
  const match = walk.match(/about (\d+) min walk/);
  if (!match || Number(match[1]) < 1) return null;
  return `~${match[1]} min walk`;
}

/**
 * Compact distance + walking estimate for the sheet's meta line, derived from the same
 * existing walk label used by Directions (never a drive time):
 *   "~400m - about 5 min walk to X" → "~400m · ~5 min walk"
 *   "~800m - about 10 min walk"     → "~800m · ~10 min walk"
 *   "~1.5 km to X"                  → "~1.5 km"
 */
export function shortWalkLabel(walk: string | null | undefined): string | null {
  if (!walk) return null;
  const match = walk.match(/^~([0-9.]+ ?(?:m|km))(?: - about (\d+) min walk)?/);
  if (!match) return walk.trim() || null;
  const distance = `~${match[1]}`;
  return match[2] ? `${distance} · ~${match[2]} min walk` : distance;
}

/* -------------------------------------------------------------- map layers */

export type MapLayersPlacementInput = { top: number; horizontal: boolean } | null;
export type MapLayersPlacement = { top: number; right: number };

/** Must match the A3.1 mobile controls geometry (44px buttons, 8px gap, 148px stack, right-3). */
const LAYERS_BUTTON_SIZE = 44;
const LAYERS_GAP = 8;
const LAYERS_STACK_HEIGHT = 148;
const LAYERS_RIGHT_GAP = 12;

/**
 * Park the layers button immediately to the left of the A3.1 controls cluster (same
 * vertical band, 8px gap) so the existing 3-button placement helper and its guarantees stay
 * intact: bottom-aligned with the vertical stack, or left of the horizontal row.
 */
export function placeMapLayersButton(controls: MapLayersPlacementInput): MapLayersPlacement | null {
  if (!controls || !Number.isFinite(controls.top)) return null;
  if (controls.horizontal) {
    return {
      top: controls.top,
      right: LAYERS_RIGHT_GAP + LAYERS_STACK_HEIGHT + LAYERS_GAP,
    };
  }
  return {
    top: controls.top + LAYERS_STACK_HEIGHT - LAYERS_BUTTON_SIZE,
    right: LAYERS_RIGHT_GAP + LAYERS_BUTTON_SIZE + LAYERS_GAP,
  };
}
