/**
 * The only slot data a signed-out visitor may see.
 *
 * The read behind this runs with the service-role client, so row-level security is not
 * what protects the private columns here — this allow-list is. Keep the two in step:
 * `PublicSlot` and `PUBLIC_SLOT_FIELDS` must stay identical, and `toPublicSlot` builds
 * the object field by field so an extra column in the database can never ride along.
 */
import type { Database } from "@/integrations/supabase/types";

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

/**
 * Read only to decide whether a row may be published; never returned.
 * Selecting them lets the visibility rule be a pure, testable predicate.
 */
export const PUBLIC_SLOT_FILTER_COLUMNS = ["approval_status", "archived", "is_available"] as const;

export const PUBLIC_SLOT_COLUMNS = [...PUBLIC_SLOT_FIELDS, ...PUBLIC_SLOT_FILTER_COLUMNS].join(", ");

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
 * for one that cannot be pinned (no approximate point yet).
 */
export function toPublicSlot(row: PublicSlotRow): PublicSlot | null {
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
  };
}
