/**
 * The only slot data a signed-out visitor may see.
 *
 * The read behind this runs with the service-role client, so row-level security is not
 * what protects the private columns here — this allow-list is. Keep the two in step:
 * `PublicSlot` and `PUBLIC_SLOT_RESPONSE_FIELDS` must stay identical, and `toPublicSlot`
 * builds the object field by field so an extra column in the database can never ride along.
 */
import type { Database } from "@/integrations/supabase/types";
import { haversineKm } from "./map-helpers";

export type SlotType = Database["public"]["Enums"]["slot_type"];

export type PublicSlot = {
  id: string;
  name: string;
  /** Neighbourhood-scale area, never the address. */
  approx_area: string;
  /** Approximate point (150–450 m from the real one). */
  public_lat: number;
  public_lng: number;
  hourly_rate: number;
  daily_rate: number;
  monthly_rate: number;
  rating: number;
  covered: boolean;
  cctv: boolean;
  disabled_access: boolean;
  /** Includes "ev", which is what the pin renderer badges on. */
  slot_type: SlotType;
  /**
   * True only when the owner's latest id_proof and latest ownership_proof are both
   * approved. Computed on the server from owner_documents; not a column on slots.
   */
  verifiedHost: boolean;
};

export const PUBLIC_SLOT_FIELDS = [
  "id",
  "name",
  "approx_area",
  "public_lat",
  "public_lng",
  "hourly_rate",
  "daily_rate",
  "monthly_rate",
  "rating",
  "covered",
  "cctv",
  "disabled_access",
  "slot_type",
] as const;

/** Exactly the keys a public response may carry: the 13 DB columns + the derived badge. */
export const PUBLIC_SLOT_RESPONSE_FIELDS = [...PUBLIC_SLOT_FIELDS, "verifiedHost"] as const;

/**
 * Read only to decide whether a row may be published; never returned.
 * Selecting them lets the visibility rule be a pure, testable predicate.
 */
export const PUBLIC_SLOT_FILTER_COLUMNS = ["approval_status", "archived", "is_available"] as const;

/** Public, server-selectable columns. Never includes owner_id or any other private column. */
export const PUBLIC_SLOT_COLUMNS = [...PUBLIC_SLOT_FIELDS, ...PUBLIC_SLOT_FILTER_COLUMNS].join(", ");

/**
 * Server-only select used by public-slots.server.ts: the public + filter columns plus
 * owner_id, which is only read to look up the owner's verification state and is dropped
 * by toPublicSlot. Never return this string in a public response.
 */
export const PUBLIC_SLOT_LOOKUP_COLUMNS = `${PUBLIC_SLOT_COLUMNS}, owner_id`;

/** Columns that must never appear in a public response. */
export const PRIVATE_SLOT_FIELDS = [
  "lat",
  "lng",
  "approx_lat",
  "approx_lng",
  "approx_seed",
  "full_address",
  "access_instructions",
  "owner_id",
] as const;

/** Only a strict boolean true shows the "Verified host" badge; everything else is false. */
export function verifiedHostFlag(value: unknown): boolean {
  return value === true;
}

export type PublicSlotRow = Record<string, unknown> & {
  approval_status?: string | null;
  archived?: boolean | null;
  is_available?: boolean | null;
};

export function isPublicSlotVisible(row: PublicSlotRow): boolean {
  return row.approval_status === "approved" && row.archived === false && row.is_available === true;
}

/**
 * Strict, field-by-field projection. Returns null for a row the public may not see and
 * for one that cannot be pinned (no approximate point yet). `verifiedHost` is passed in
 * from the server's owner lookup; anything other than boolean true becomes false.
 */
export function toPublicSlot(row: PublicSlotRow, verifiedHost: unknown = false): PublicSlot | null {
  if (!isPublicSlotVisible(row)) return null;

  const id = row.id;
  const slotType = row.slot_type;
  const lat = row.public_lat;
  const lng = row.public_lng;
  if (typeof id !== "string" || id.length === 0) return null;
  if (typeof slotType !== "string" || slotType.length === 0) return null;
  if (typeof lat !== "number" || !Number.isFinite(lat)) return null;
  if (typeof lng !== "number" || !Number.isFinite(lng)) return null;

  return {
    id,
    name: typeof row.name === "string" ? row.name : "",
    approx_area: typeof row.approx_area === "string" ? row.approx_area : "",
    public_lat: lat,
    public_lng: lng,
    hourly_rate: typeof row.hourly_rate === "number" ? row.hourly_rate : 0,
    daily_rate: typeof row.daily_rate === "number" ? row.daily_rate : 0,
    monthly_rate: typeof row.monthly_rate === "number" ? row.monthly_rate : 0,
    rating: typeof row.rating === "number" ? row.rating : 0,
    covered: row.covered === true,
    cctv: row.cctv === true,
    disabled_access: row.disabled_access === true,
    slot_type: slotType as SlotType,
    verifiedHost: verifiedHostFlag(verifiedHost),
  };
}

/* ------------------------------------------------------------- listing policy */

export const PUBLIC_SLOTS_DEFAULT_LIMIT = 100;
export const PUBLIC_SLOTS_MAX_LIMIT = 100;
/** Same city-scale radius the wide window search uses (search.server.ts). */
export const PUBLIC_SLOTS_RADIUS_KM = 30;
export const PUBLIC_SLOTS_CACHE_TTL_MS = 60_000;
export const PUBLIC_SLOTS_CACHE_ROUND = 2;
export const PUBLIC_SLOTS_CACHE_MAX_ENTRIES = 50;
/** Hard ceiling on rows read for one lat/lng bounding box. */
export const PUBLIC_SLOTS_MAX_ROWS = 500;

export function clampPublicSlotsLimit(limit: unknown): number {
  if (typeof limit !== "number" || !Number.isFinite(limit)) return PUBLIC_SLOTS_DEFAULT_LIMIT;
  return Math.min(Math.max(Math.trunc(limit), 1), PUBLIC_SLOTS_MAX_LIMIT);
}

export function publicSlotsCacheKey(input: {
  lat?: number | null;
  lng?: number | null;
  limit?: unknown;
}): string {
  const limit = clampPublicSlotsLimit(input.limit);
  const hasLocation =
    typeof input.lat === "number" &&
    Number.isFinite(input.lat) &&
    typeof input.lng === "number" &&
    Number.isFinite(input.lng);
  if (!hasLocation) return `all:${limit}`;
  return `near:${input.lat!.toFixed(PUBLIC_SLOTS_CACHE_ROUND)}:${input.lng!.toFixed(PUBLIC_SLOTS_CACHE_ROUND)}:${limit}`;
}

export type BoundingBox = { minLat: number; maxLat: number; minLng: number; maxLng: number };

/** Degrees-only box for a radius around a point; longitude widens with latitude. */
export function boundingBoxFor(lat: number, lng: number, km: number): BoundingBox {
  const dLat = km / 111;
  const dLng = km / (111 * Math.max(0.1, Math.cos((lat * Math.PI) / 180)));
  return { minLat: lat - dLat, maxLat: lat + dLat, minLng: lng - dLng, maxLng: lng + dLng };
}

/**
 * Public slots within the radius of a point, nearest first, capped to the limit. Equal
 * distances fall back to the id so the order is deterministic. The input is not mutated.
 */
export function rankPublicSlots(
  slots: readonly PublicSlot[],
  input: { lat: number; lng: number; limit?: unknown; radiusKm?: number },
): PublicSlot[] {
  const origin = { lat: input.lat, lng: input.lng };
  const radiusKm = input.radiusKm ?? PUBLIC_SLOTS_RADIUS_KM;
  return slots
    .map((slot) => ({
      slot,
      distance: haversineKm(origin, { lat: slot.public_lat, lng: slot.public_lng }),
    }))
    .filter((entry) => entry.distance <= radiusKm)
    .sort((a, b) => a.distance - b.distance || a.slot.id.localeCompare(b.slot.id))
    .slice(0, clampPublicSlotsLimit(input.limit))
    .map((entry) => entry.slot);
}
