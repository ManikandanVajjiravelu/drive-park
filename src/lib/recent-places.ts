/**
 * The driver's last few picked destinations, kept in one localStorage key.
 *
 * Every storage access is wrapped: private-mode browsers throw on `setItem`, quota can
 * be exhausted, and an older build of the app may have written anything at all. A
 * broken list must never break the map, so every failure degrades to "no recents".
 */

export type RecentPlace = {
  label: string;
  lat: number;
  lng: number;
  /** ISO timestamp of when the place was picked. */
  pickedAt: string;
};

/** The slice of `Storage` this module needs, injectable so tests avoid a real browser. */
export type RecentStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

export const RECENT_PLACES_KEY = "usop:recent-places:v1";
export const RECENT_PLACES_LIMIT = 5;

/**
 * Coordinates are the identity, to about a metre. The label is provider display text
 * and can differ between two responses for the same place, so including it would file
 * one place twice; using the label alone would merge two genuinely different places
 * that share a name.
 */
function placeId(place: { lat: number; lng: number }): string {
  return `${place.lat.toFixed(5)},${place.lng.toFixed(5)}`;
}

function isRecentPlace(value: unknown): value is RecentPlace {
  if (typeof value !== "object" || value === null) return false;
  const p = value as Record<string, unknown>;
  return (
    typeof p.label === "string" &&
    p.label.trim().length > 0 &&
    typeof p.lat === "number" &&
    Number.isFinite(p.lat) &&
    typeof p.lng === "number" &&
    Number.isFinite(p.lng) &&
    typeof p.pickedAt === "string" &&
    p.pickedAt.length > 0
  );
}

/** Parse a stored value, dropping anything unrecognisable or duplicated. */
export function parseRecentPlaces(raw: string | null): RecentPlace[] {
  if (!raw) return [];

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];

  const seen = new Set<string>();
  const out: RecentPlace[] = [];
  for (const item of parsed) {
    if (!isRecentPlace(item)) continue;
    const id = placeId(item);
    if (seen.has(id)) continue;
    seen.add(id);
    out.push({
      label: item.label.trim(),
      lat: item.lat,
      lng: item.lng,
      pickedAt: item.pickedAt,
    });
    if (out.length === RECENT_PLACES_LIMIT) break;
  }
  return out;
}

/** Newest first, one entry per place, capped. */
export function mergeRecentPlace(
  existing: readonly RecentPlace[],
  place: RecentPlace,
): RecentPlace[] {
  const id = placeId(place);
  return [place, ...existing.filter((p) => placeId(p) !== id)].slice(0, RECENT_PLACES_LIMIT);
}

function defaultStorage(): RecentStorage | null {
  try {
    // Reading `localStorage` itself throws in some sandboxed frames.
    return typeof globalThis.localStorage === "undefined" ? null : globalThis.localStorage;
  } catch {
    return null;
  }
}

export function readRecentPlaces(storage: RecentStorage | null = defaultStorage()): RecentPlace[] {
  if (!storage) return [];
  try {
    return parseRecentPlaces(storage.getItem(RECENT_PLACES_KEY));
  } catch {
    return [];
  }
}

/**
 * Record a pick and return the new list. A rejected place (blank label, non-finite
 * coordinates) leaves the list untouched, and a failed write still returns the list
 * the caller should show for this session.
 */
export function addRecentPlace(
  place: { label: string; lat: number; lng: number; pickedAt?: string },
  storage: RecentStorage | null = defaultStorage(),
): RecentPlace[] {
  const candidate: unknown = {
    label: place.label,
    lat: place.lat,
    lng: place.lng,
    pickedAt: place.pickedAt ?? new Date().toISOString(),
  };
  if (!isRecentPlace(candidate)) return readRecentPlaces(storage);

  const next = mergeRecentPlace(readRecentPlaces(storage), candidate);
  if (storage) {
    try {
      storage.setItem(RECENT_PLACES_KEY, JSON.stringify(next));
    } catch {
      // Quota exhausted or storage disabled: keep the in-memory list.
    }
  }
  return next;
}

export function clearRecentPlaces(storage: RecentStorage | null = defaultStorage()): void {
  if (!storage) return;
  try {
    storage.removeItem(RECENT_PLACES_KEY);
  } catch {
    // Nothing useful to do; the next read will try again.
  }
}
