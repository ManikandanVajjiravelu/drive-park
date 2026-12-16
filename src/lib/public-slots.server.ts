// Server-only: the public slot list. Reads with the service-role client, exactly like
// the public window search, so no database policy or column grant is added or needed.
// The projection in ./public-slots.ts is the only thing between the table and a guest.
import {
  PUBLIC_SLOTS_CACHE_MAX_ENTRIES,
  PUBLIC_SLOTS_CACHE_TTL_MS,
  PUBLIC_SLOTS_MAX_ROWS,
  PUBLIC_SLOTS_RADIUS_KM,
  PUBLIC_SLOT_COLUMNS,
  boundingBoxFor,
  clampPublicSlotsLimit,
  publicSlotsCacheKey,
  rankPublicSlots,
  toPublicSlot,
  type BoundingBox,
  type PublicSlot,
  type PublicSlotRow,
} from "./public-slots";

// The service-role client is deliberately loose at this boundary; the projection in
// ./public-slots.ts, not this type, is what constrains what leaves the server.
type SlotsDb = {
  from: (table: "slots") => any;
};

export type ListPublicSlotsOptions = {
  lat?: number | null;
  lng?: number | null;
  limit?: unknown;
  /** Test seam for the TTL check; defaults to Date.now(). */
  now?: number;
};

type CacheEntry = { expiresAt: number; slots: PublicSlot[] };

const cache = new Map<string, CacheEntry>();

export function clearPublicSlotsCache(): void {
  cache.clear();
}

/** Shared DB-side visibility filter; private columns are never selected or returned. */
function publicSlotsQuery(db: SlotsDb) {
  return db
    .from("slots")
    .select(PUBLIC_SLOT_COLUMNS)
    .eq("approval_status", "approved")
    .eq("archived", false)
    .eq("is_available", true)
    .not("public_lat", "is", null)
    .not("public_lng", "is", null)
    .not("slot_type", "is", null);
}

function mapRows(rows: readonly PublicSlotRow[]): PublicSlot[] {
  const out: PublicSlot[] = [];
  for (const row of rows) {
    const mapped = toPublicSlot(row);
    if (mapped) out.push(mapped);
  }
  return out;
}

/**
 * Rows inside a bounding box. The hard ceiling means a dense city box never returns
 * unbounded rows; rows past the cap are not considered (ordering by id makes the cut
 * deterministic). The proper long-term fix is an index plus a smaller paged query.
 */
async function fetchBoxRows(db: SlotsDb, box: BoundingBox): Promise<PublicSlotRow[]> {
  const { data, error } = await publicSlotsQuery(db)
    .gte("public_lat", box.minLat)
    .lte("public_lat", box.maxLat)
    .gte("public_lng", box.minLng)
    .lte("public_lng", box.maxLng)
    .order("id")
    .range(0, PUBLIC_SLOTS_MAX_ROWS - 1);
  if (error) throw error;
  return (data ?? []) as PublicSlotRow[];
}

export async function listPublicSlots(
  db: SlotsDb,
  options: ListPublicSlotsOptions = {},
): Promise<PublicSlot[]> {
  const limit = clampPublicSlotsLimit(options.limit);
  const hasLocation =
    typeof options.lat === "number" &&
    Number.isFinite(options.lat) &&
    typeof options.lng === "number" &&
    Number.isFinite(options.lng);
  const now = options.now ?? Date.now();
  const key = publicSlotsCacheKey({
    lat: hasLocation ? options.lat : null,
    lng: hasLocation ? options.lng : null,
    limit,
  });

  const cached = cache.get(key);
  if (cached && cached.expiresAt > now) return cached.slots.slice(0, limit);

  let slots: PublicSlot[];

  if (hasLocation) {
    const lat = options.lat as number;
    const lng = options.lng as number;
    const box = boundingBoxFor(lat, lng, PUBLIC_SLOTS_RADIUS_KM);
    const rows = await fetchBoxRows(db, box);
    slots = rankPublicSlots(mapRows(rows), {
      lat,
      lng,
      limit,
      radiusKm: PUBLIC_SLOTS_RADIUS_KM,
    });
  } else {
    // No location: never an unbounded read and never "first by id" — best rated first.
    const { data, error } = await publicSlotsQuery(db)
      .order("rating", { ascending: false })
      .order("id")
      .limit(limit);
    if (error) throw error;
    slots = mapRows((data ?? []) as PublicSlotRow[]).slice(0, limit);
  }

  // Keep the in-isolate cache bounded: drop expired entries, then the oldest insertion.
  for (const [entryKey, entry] of cache) {
    if (entry.expiresAt <= now) cache.delete(entryKey);
  }
  if (cache.size >= PUBLIC_SLOTS_CACHE_MAX_ENTRIES) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
  cache.set(key, { expiresAt: now + PUBLIC_SLOTS_CACHE_TTL_MS, slots });

  return slots.slice(0, limit);
}
