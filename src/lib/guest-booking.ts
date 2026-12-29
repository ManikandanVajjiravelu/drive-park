import { DURATION_LIMITS } from "./bookings.schema";
import { isValidDuration, validateArriveValue } from "./map-helpers";
import { localInput, parseLocalInput } from "./map-discovery";

/**
 * Guest-first discovery helpers.
 *
 * A guest can view a public space, choose an arrival time + rate + duration, and check
 * availability and total before signing in. The chosen preferences travel in the safe
 * relative `next` path (`/slot/<id>?start=…&length=…&rate=…`), which the authenticated slot
 * page already accepts as prefill. No private data, prices or availability are computed
 * here: totals and verdicts always come from the existing public search/quote server code.
 */
export type GuestRate = keyof typeof DURATION_LIMITS;

export type GuestWindowPrefs = {
  /** Local `datetime-local` value (`YYYY-MM-DDTHH:mm`). */
  arrive: string;
  length: number;
  rate: GuestRate;
};

export const DEFAULT_GUEST_RATE: GuestRate = "hourly";

export function defaultGuestLength(rate: GuestRate): number {
  return rate === "hourly" ? 2 : 1;
}

export function defaultGuestArrive(now: number = Date.now()): string {
  return localInput(now + 15 * 60_000);
}

export function isGuestRate(value: unknown): value is GuestRate {
  return value === "hourly" || value === "daily" || value === "monthly";
}

export function guestRateLabel(rate: GuestRate): string {
  return rate === "hourly" ? "Hourly" : rate === "daily" ? "Daily" : "Monthly";
}

export function guestDurationLabel(rate: GuestRate): string {
  return rate === "hourly"
    ? "Length (hours)"
    : rate === "daily"
      ? "Length (days)"
      : "Length (months)";
}

export function guestDurationError(rate: GuestRate): string {
  return rate === "hourly"
    ? "Hourly duration must be 0.5 to 24 hours in half-hour steps"
    : rate === "daily"
      ? "Daily duration must be 1 to 30 whole days"
      : "Monthly duration must be 1 to 12 whole months";
}

export function guestRatePrice(
  slot: { hourly_rate: number; daily_rate: number; monthly_rate: number },
  rate: GuestRate,
): number {
  return rate === "hourly"
    ? slot.hourly_rate
    : rate === "daily"
      ? slot.daily_rate
      : slot.monthly_rate;
}

export type GuestWindowCheck =
  | { ok: true; startTime: string; length: number; rate: GuestRate }
  | { ok: false; error: string };

/**
 * Validate the guest's chosen arrival/duration/rate. The returned `startTime` is the ISO
 * instant passed to the public search and then to booking prefill; nothing is booked here.
 */
export function validateGuestWindow(
  input: GuestWindowPrefs,
  now: number = Date.now(),
): GuestWindowCheck {
  if (!isGuestRate(input.rate)) return { ok: false, error: "Choose a valid rate." };
  const arrive = parseLocalInput(input.arrive);
  if (!arrive) return { ok: false, error: "Choose a valid arrival time." };
  const arriveCheck = validateArriveValue(input.arrive, now);
  if (!arriveCheck.ok) return { ok: false, error: arriveCheck.message };
  if (!isValidDuration(input.length, DURATION_LIMITS[input.rate])) {
    return { ok: false, error: guestDurationError(input.rate) };
  }
  return { ok: true, startTime: arrive.toISOString(), length: input.length, rate: input.rate };
}

/**
 * Sanitise `/park/<id>` search params into a valid window. Invalid/past/missing values fall
 * back to safe defaults so a shared link can never crash the page or leak an invalid time
 * into the booking prefill.
 */
export function parseGuestWindowSearch(
  search: Record<string, unknown>,
  now: number = Date.now(),
): GuestWindowPrefs {
  const rate = isGuestRate(search.rate) ? search.rate : DEFAULT_GUEST_RATE;
  const rawLength = typeof search.length === "number" ? search.length : Number(search.length);
  const length =
    Number.isFinite(rawLength) && isValidDuration(rawLength, DURATION_LIMITS[rate])
      ? rawLength
      : defaultGuestLength(rate);
  const rawArrive = typeof search.arrive === "string" ? search.arrive : "";
  const arriveValid = parseLocalInput(rawArrive) !== null && validateArriveValue(rawArrive, now).ok;
  return { arrive: arriveValid ? rawArrive : defaultGuestArrive(now), length, rate };
}

/** Relative path + query for the authenticated slot booking page (used as safe `next`). */
export function buildSlotBookingPath(
  slotId: string,
  check: {
    startTime: string;
    length: number;
    rate: GuestRate;
  },
): string {
  const params = new URLSearchParams({
    start: check.startTime,
    length: String(check.length),
    rate: check.rate,
  });
  return `/slot/${encodeURIComponent(slotId)}?${params.toString()}`;
}

/** Relative public detail URL with the chosen window, safe for `next` and for the header. */
export function buildGuestDetailPath(slotId: string, prefs: GuestWindowPrefs): string {
  const params = new URLSearchParams({
    arrive: prefs.arrive,
    length: String(prefs.length),
    rate: prefs.rate,
  });
  return `/park/${encodeURIComponent(slotId)}?${params.toString()}`;
}
