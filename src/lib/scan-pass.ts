/**
 * Entry-pass token rules shared by the QR generator, the public guard page and the tests.
 *
 * The token is self-describing (`v1.<reservation>.<expiry>.<hmac>`) so the scanner can
 * reject tampering *before* touching the database, and so no schema change is needed to
 * start issuing passes. Signing and verification live in scan-pass.server.ts (node:crypto);
 * everything here is safe on both sides of the wire.
 */

export const SCAN_PASS_VERSION = "v1";

/** A pass stays valid this long after the booking ends: queues at the gate, late exits. */
export const SCAN_PASS_GRACE_MS = 2 * 60 * 60 * 1000;

/** Bounded so a hostile path segment cannot reach the signer. */
export const SCAN_PASS_MAX_TOKEN_LENGTH = 512;

export type ScanPassPayload = {
  reservationId: string;
  expiresAtMs: number;
};

export type ScanPassFailure = "malformed" | "bad_signature" | "expired";

export type ScanPassVerification =
  | { ok: true; payload: ScanPassPayload }
  | { ok: false; reason: ScanPassFailure };

export type ScanPassParts = {
  version: string;
  reservationPart: string;
  expiresPart: string;
  signaturePart: string;
};

const RESERVATION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isReservationId(value: string): boolean {
  return RESERVATION_ID.test(value);
}

/**
 * Expiry for a pass: the booking's end plus the grace window. A missing or unparseable end
 * time yields null, and the caller must not issue a pass at all rather than guess.
 */
export function scanPassExpiry(
  endTimeIso: string | null | undefined,
  graceMs = SCAN_PASS_GRACE_MS,
): number | null {
  if (!endTimeIso) return null;
  const end = Date.parse(endTimeIso);
  if (!Number.isFinite(end)) return null;
  return end + graceMs;
}

/** Absolute URL (or path) a guard scans. Encoded so the token is one path segment. */
export function scanPassPath(token: string): string {
  return `/scan/${encodeURIComponent(token)}`;
}

/** Absolute URL for the QR, when the origin is known (client side). */
export function scanPassUrl(token: string, origin: string): string {
  const trimmed = origin.replace(/\/+$/, "");
  return `${trimmed}${scanPassPath(token)}`;
}

/** Cheap structural check; returns the four parts or null. No crypto here. */
export function splitScanPassToken(token: string): ScanPassParts | null {
  if (!token || token.length > SCAN_PASS_MAX_TOKEN_LENGTH) return null;
  const parts = token.split(".");
  if (parts.length !== 4) return null;
  const [version, reservationPart, expiresPart, signaturePart] = parts;
  if (version !== SCAN_PASS_VERSION) return null;
  if (!reservationPart || !expiresPart || !signaturePart) return null;
  return { version, reservationPart, expiresPart, signaturePart };
}

/** The signed material: version, reservation and expiry, never the signature itself. */
export function scanPassSignedPayload(
  parts: Pick<ScanPassParts, "version" | "reservationPart" | "expiresPart">,
): string {
  return `${parts.version}.${parts.reservationPart}.${parts.expiresPart}`;
}

/* ------------------------------------------------------- scanner presentation */

/** A pass is usable from this long before the booking starts. */
export const SCAN_VALID_BEFORE_MS = 15 * 60 * 1000;
/** A pass stops being usable this long after the booking ends. */
export const SCAN_VALID_AFTER_MS = 60 * 60 * 1000;

export const PLATE_MASK_CHAR = "•";

/**
 * Mask a vehicle plate for the public scanner: first two and last two characters stay,
 * every middle character becomes a fixed mask. A plate of four characters or fewer is
 * fully masked — keeping the outer two on both sides would reveal the whole plate.
 * Null, undefined and blank input become null.
 */
export function maskPlate(plate: string | null | undefined): string | null {
  if (typeof plate !== "string" || plate.trim().length === 0) return null;
  if (plate.length <= 4) return PLATE_MASK_CHAR.repeat(plate.length);
  return `${plate.slice(0, 2)}${PLATE_MASK_CHAR.repeat(plate.length - 4)}${plate.slice(-2)}`;
}

export type ScanPassWindowState = "cancelled" | "not_yet" | "valid" | "expired" | "invalid";

/**
 * The functional window for a booking: valid from start − 15 min through end + 60 min
 * (both boundaries inclusive). Cancelled wins over everything; unparseable times or an
 * inverted window are invalid rather than guessed at.
 */
export function classifyScanPassWindow(input: {
  status?: string | null;
  startsAt?: string | null;
  endsAt?: string | null;
  now: number;
}): ScanPassWindowState {
  if (input.status === "cancelled") return "cancelled";
  if (!input.startsAt || !input.endsAt) return "invalid";
  const start = Date.parse(input.startsAt);
  const end = Date.parse(input.endsAt);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) return "invalid";
  if (input.now < start - SCAN_VALID_BEFORE_MS) return "not_yet";
  if (input.now > end + SCAN_VALID_AFTER_MS) return "expired";
  return "valid";
}

export type ScanPassViewBase<TStatus extends string = string> = {
  slotName: string;
  area: string;
  plate: string | null;
  driverFirstName: string | null;
  startsAt: string;
  endsAt: string;
  status: TStatus;
};

/** Build the public scanner view. The plate leaves this function masked, never raw. */
export function buildScanPassView<TStatus extends string>(input: {
  reservation: {
    status: TStatus;
    start_time: string;
    end_time: string;
    vehicle_plate: string | null;
  };
  slot?: { name?: string | null; approx_area?: string | null } | null;
  driver?: { name?: string | null } | null;
}): ScanPassViewBase<TStatus> {
  const first = input.driver?.name?.trim().split(/\s+/)[0];
  return {
    slotName: input.slot?.name ?? "Parking space",
    area: input.slot?.approx_area ?? "",
    plate: maskPlate(input.reservation.vehicle_plate),
    driverFirstName: first || null,
    startsAt: input.reservation.start_time,
    endsAt: input.reservation.end_time,
    status: input.reservation.status,
  };
}
