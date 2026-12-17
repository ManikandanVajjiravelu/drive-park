/**
 * Anchor rules for the signed-out /park map.
 *
 * A picked destination always wins. Without one, the browser location (once granted)
 * anchors the nearest-first pins and the window search; without either, the slots query
 * keeps today's no-coordinate (top-rated) call. Pure so it is unit-tested without a DOM.
 */
import { PUBLIC_SLOTS_DEFAULT_LIMIT, publicSlotsCacheKey } from "./public-slots";

export type GeoPoint = { lat: number; lng: number };
export type AnchorSource = "destination" | "location";
export type SlotsAnchor = GeoPoint & { source: AnchorSource };

function isUsablePoint(point: GeoPoint | null | undefined): point is GeoPoint {
  return (
    !!point &&
    Number.isFinite(point.lat) &&
    Number.isFinite(point.lng) &&
    point.lat >= -90 &&
    point.lat <= 90 &&
    point.lng >= -180 &&
    point.lng <= 180
  );
}

/** Destination beats browser location; an unusable point is ignored. */
export function resolveSlotsAnchor(input: {
  destination?: GeoPoint | null;
  location?: GeoPoint | null;
}): SlotsAnchor | null {
  if (isUsablePoint(input.destination)) {
    return { lat: input.destination.lat, lng: input.destination.lng, source: "destination" };
  }
  if (isUsablePoint(input.location)) {
    return { lat: input.location.lat, lng: input.location.lng, source: "location" };
  }
  return null;
}

/**
 * React Query key for the public slots list: rounded coordinates + limit, using the same
 * cache-key rule the server uses, so re-renders and tiny location jitter do not re-query.
 */
export function publicSlotsQueryKey(input: {
  destination?: GeoPoint | null;
  location?: GeoPoint | null;
  limit?: number;
}): readonly ["public-slots", string] {
  const anchor = resolveSlotsAnchor(input);
  return [
    "public-slots",
    publicSlotsCacheKey({
      lat: anchor?.lat ?? null,
      lng: anchor?.lng ?? null,
      limit: input.limit ?? PUBLIC_SLOTS_DEFAULT_LIMIT,
    }),
  ] as const;
}

/**
 * Whether to ask the browser for its location. A destination suppresses the prompt
 * entirely; the automatic request happens once; an explicit tap may retry.
 */
export function shouldRequestLocation(input: {
  destination?: GeoPoint | null;
  attempted: boolean;
  userAsked?: boolean;
}): boolean {
  if (isUsablePoint(input.destination)) return false;
  if (input.userAsked) return true;
  return !input.attempted;
}
