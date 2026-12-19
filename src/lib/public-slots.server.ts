// Server-only: the public slot list. Reads with the service-role client, exactly like
// the public window search, so no database policy or column grant is added or needed.
// The projection in ./public-slots.ts is the only thing between the table and a guest.
import {
  PUBLIC_SLOTS_CACHE_MAX_ENTRIES,
  PUBLIC_SLOTS_CACHE_TTL_MS,
  PUBLIC_SLOTS_MAX_ROWS,
  PUBLIC_SLOTS_RADIUS_KM,
  PUBLIC_SLOT_LOOKUP_COLUMNS,
  boundingBoxFor,
  clampPublicSlotsLimit,
  publicSlotsCacheKey,
  rankPublicSlots,
  toPublicSlot,
  verifiedHostFlag,
  type BoundingBox,
  type PublicSlot,
  type PublicSlotRow,
} from "./public-slots";

// The service-role client is deliberately loose at this boundary; the projection in
// ./public-slots.ts, not this type, is what constrains what leaves the server.
type SlotsDb = {
  from: (table: "slots") => any;
};

/** Loose view of the admin client's rpc(); only owner_documents_approved is called. */
type OwnerVerificationRpc = {
  rpc?: (fn: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error?: unknown }>;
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

/**
 * Shared DB-side visibility filter. owner_id is selected server-only (lookup columns) and
 * dropped by toPublicSlot; no private column is ever returned.
 */
function publicSlotsQuery(db: SlotsDb) {
  return db
    .from("slots")
    .select(PUBLIC_SLOT_LOOKUP_COLUMNS)
    .eq("approval_status", "approved")
    .eq("archived", false)
    .eq("is_available", true)
    .not("public_lat", "is", null)
    .not("public_lng", "is", null)
    .not("slot_type", "is", null);
}

/**
 * Owner verification via the existing database function (service_role execute only).
 * A missing rpc, an error or an unexpected result fails closed to false: the list still
 * serves and the badge is simply hidden.
 */
async function lookupVerifiedHost(db: SlotsDb, ownerId: string): Promise<boolean> {
  const rpc = (db as unknown as OwnerVerificationRpc).rpc;
  if (typeof rpc !== "function") return false;
  try {
    const { data, error } = await rpc.call(db, "owner_documents_approved", { _owner: ownerId });
    if (error) return false;
    return verifiedHostFlag(data);
  } catch {
    return false;
  }
}

/**
 * Map rows through the allow-list, resolving owner verification once per distinct owner in
 * this request (a per-request Map, not a global cache). owner_id is read only here.
 */
async function mapRows(db: SlotsDb, rows: readonly PublicSlotRow[]): Promise<PublicSlot[]> {
  const verifiedByOwner = new Map<string, boolean>();
  const out: PublicSlot[] = [];
  for (const row of rows) {
    // Usable owner id = a string with non-whitespace content. The trimmed value is the
    // cache key and the RPC argument; row.owner_id is never rewritten.
    const ownerId = typeof row.owner_id === "string" ? row.owner_id.trim() : "";
    let verified = false;
    if (ownerId) {
      const cached = verifiedByOwner.get(ownerId);
      if (cached !== undefined) {
        verified = cached;
      } else {
        verified = await lookupVerifiedHost(db, ownerId);
        verifiedByOwner.set(ownerId, verified);
      }
    }
    const mapped = toPublicSlot(row, verified);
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
    slots = rankPublicSlots(await mapRows(db, rows), {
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
    slots = (await mapRows(db, (data ?? []) as PublicSlotRow[])).slice(0, limit);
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
