/**
 * Pure helpers for the map screen and the owner demand view.
 *
 * Nothing here touches React, the DOM, Supabase or Google Maps, so every helper is
 * unit-tested in tests/map-helpers.test.ts. Booking, pricing and availability rules stay
 * in src/lib/quote.ts / src/lib/pricing.ts — this module only ranks, filters and labels
 * what the server already returned.
 */
/* ------------------------------------------------------------------ geography */

export type LatLng = { lat: number; lng: number };

/** Great-circle distance in km. */
export function haversineKm(a: LatLng, b: LatLng): number {
  const R = 6371;
  const dLat = ((b.lat - a.lat) * Math.PI) / 180;
  const dLng = ((b.lng - a.lng) * Math.PI) / 180;
  const s =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((a.lat * Math.PI) / 180) * Math.cos((b.lat * Math.PI) / 180) * Math.sin(dLng / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(s), Math.sqrt(1 - s));
}

/** Same distance in metres, the unit the walk-time label and viewport tolerance use. */
export function distanceMetres(a: LatLng, b: LatLng): number {
  return haversineKm(a, b) * 1000;
}

/**
 * Panning by less than this must not offer a new search: idle fires on every small
 * camera settle and 50 m is roughly one zoom-14 screen nudge.
 */
export const VIEWPORT_TOLERANCE_M = 50;

/**
 * True when the camera moved far enough from the area that was last searched that a
 * "search this area" offer makes sense. No last search (or no viewport yet) → false, so
 * the offer only appears after the driver has actually searched an area.
 */
export function viewportMoved(
  next: LatLng | null | undefined,
  last: LatLng | null | undefined,
  toleranceM = VIEWPORT_TOLERANCE_M,
): boolean {
  if (!next || !last) return false;
  return distanceMetres(next, last) > toleranceM;
}

export type AreaPillGate = {
  /** A window search is active and successful (not errored/cleared). */
  windowActive: boolean;
  /** The search request is in flight. */
  fetching: boolean;
  /** A real user drag/zoom has happened since the fit settled (or the search began). */
  userMovedSinceFit: boolean;
  /** Latest camera centre reported by the map. */
  viewport: LatLng | null | undefined;
  /** Post-fit camera centre; the search anchor until a fit settles, or if the fit is withheld. */
  baseline: LatLng | null | undefined;
};

/**
 * The "Search this area" offer is only for a camera the driver moved themselves. After a
 * window search the programmatic fit changes the viewport, and that must never count: the
 * pill is eligible only for an active, settled search, after a real user gesture since the
 * fit, and when the camera moved more than VIEWPORT_TOLERANCE_M from the post-fit baseline.
 */
export function areaPillEligible(gate: AreaPillGate): boolean {
  if (!gate.windowActive || gate.fetching || !gate.userMovedSinceFit) return false;
  return viewportMoved(gate.viewport, gate.baseline);
}

/** The driver's walking speed used for the short-distance walk estimate. */
export const WALK_METRES_PER_MINUTE = 80;

/** Beyond this, a pin's approximate position is too coarse to promise a walk. */
export const WALK_LABEL_MAX_METRES = 1200;

/** Ceiling minutes for a distance; null distance has no label. Never below one minute. */
export function walkMinutes(metres: number | null | undefined): number | null {
  if (metres == null || !Number.isFinite(metres) || metres < 0) return null;
  return Math.max(1, Math.ceil(metres / WALK_METRES_PER_MINUTE));
}

/** Pins are approximate, so show 50 m steps and never round a real distance down to 0. */
function roundedMetres(metres: number): number {
  return Math.max(50, Math.round(metres / 50) * 50);
}

/**
 * Short distances read as a rounded distance plus a walk estimate. Longer ones read as
 * kilometres with no walking time — a 30 km "walk" is a lie, not a label.
 *
 *   ~400m - about 5 min walk to Phoenix Mall
 *   ~800m - about 10 min walk                (no destination typed)
 *   ~1.5 km to Phoenix Mall                   (no walking minutes)
 */
export function walkTimeLabel(
  metres: number | null | undefined,
  destination?: string | null,
): string | null {
  if (metres == null || !Number.isFinite(metres) || metres < 0) return null;
  const to = destination?.trim();
  if (metres <= WALK_LABEL_MAX_METRES) {
    const distance = roundedMetres(metres);
    const minutes = walkMinutes(distance) ?? 1;
    return to
      ? `~${distance}m - about ${minutes} min walk to ${to}`
      : `~${distance}m - about ${minutes} min walk`;
  }
  const km = (metres / 1000).toFixed(1);
  return to ? `~${km} km to ${to}` : `~${km} km`;
}

/* ------------------------------------------------------------------ directions */

export type DirectionsPlatform = "ios" | "other";

/** iOS check is injectable so tests never depend on the test runner's user agent. */
export function detectDirectionsPlatform(userAgent?: string | null): DirectionsPlatform {
  const ua = userAgent ?? (typeof navigator !== "undefined" ? navigator.userAgent : "");
  return /iPad|iPhone|iPod/.test(ua) ? "ios" : "other";
}

/**
 * Deep link for driving directions to a pin.
 * Coordinates are authoritative; the label is only used where the scheme supports it.
 * Returns "" when coordinates are missing, so the caller can hide the button.
 */
export function buildDirectionsUrl(
  lat: number | null | undefined,
  lng: number | null | undefined,
  label?: string | null,
  platform: DirectionsPlatform = detectDirectionsPlatform(),
): string {
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return "";
  const dest = `${lat},${lng}`;
  const name = label?.trim();

  if (platform === "ios") {
    // Apple Maps: ll pins the coordinates, q supplies the encoded label.
    return name ? `maps://?q=${encodeURIComponent(name)}&ll=${dest}` : `maps://?q=${dest}`;
  }

  // Google Maps Directions URL API: a coordinate destination keeps the pin exact.
  return `https://www.google.com/maps/dir/?api=1&destination=${dest}`;
}

/* ------------------------------------------------------------------ sorting */

export type MapSortMode = "best" | "price" | "distance";

export type Rankable = {
  available: boolean;
  /** A window search that did not return this space. Never a verdict about the space itself. */
  outside?: boolean;
  /** km from the anchor, or null when the position is unknown. */
  distance: number | null;
  /** The price shown on the pin: window total, or the listed rate. */
  price: number | null;
  rating: number;
};

/** Unknown numbers sort last, never as zero. */
function num(value: number | null): number {
  return value == null || !Number.isFinite(value) ? Number.POSITIVE_INFINITY : value;
}

/**
 * Available first (booked spaces never outrank free ones), then the chosen order:
 * best = rating, then distance; cheapest = price, then distance; closest = distance.
 * Rating ties fall back to distance, and every remaining tie keeps the input order.
 */
export function compareRankable(a: Rankable, b: Rankable, mode: MapSortMode): number {
  if (a.available !== b.available) return a.available ? -1 : 1;
  const aOutside = a.outside ?? false;
  const bOutside = b.outside ?? false;
  if (aOutside !== bOutside) return aOutside ? 1 : -1;
  if (mode === "best") {
    return b.rating - a.rating || num(a.distance) - num(b.distance) || num(a.price) - num(b.price);
  }
  if (mode === "price") {
    return num(a.price) - num(b.price) || num(a.distance) - num(b.distance) || b.rating - a.rating;
  }
  return num(a.distance) - num(b.distance) || num(a.price) - num(b.price) || b.rating - a.rating;
}

/** Stable sort: equal items keep their incoming order. */
export function sortForMap<T extends Rankable>(items: readonly T[], mode: MapSortMode): T[] {
  return items
    .map((item, index) => ({ item, index }))
    .sort((a, b) => compareRankable(a.item, b.item, mode) || a.index - b.index)
    .map(({ item }) => item);
}

/* --------------------------------------------------------------- window length */

export type DurationLimits = { min: number; max: number; step: number };

/**
 * True when `value` sits on the step grid for these limits (half-hour steps, whole days,
 * whole months). Compares the rounded step count instead of adding an epsilon to the
 * quotient: `Number.isInteger(4 + 1e-9)` is false, which made every valid length look
 * invalid and left the map's Search button disabled.
 */
export function isValidDuration(value: number, limits: DurationLimits): boolean {
  if (!Number.isFinite(value)) return false;
  if (value < limits.min || value > limits.max) return false;
  const steps = value / limits.step;
  return Math.abs(steps - Math.round(steps)) < 1e-9;
}

/* --------------------------------------------------------------- window search */

/** The one label the list, the pins and the info window use for a non-returned space. */
export const WINDOW_OUTSIDE_LABEL = "Outside this search area";

export type WindowVerdict = "available" | "unavailable" | "outside";

/**
 * A window search only speaks about the spaces it returned. A null result means "outside
 * this search", never "unavailable", and an inactive window has no verdict at all.
 */
export function windowVerdict(
  result: { available: boolean } | null | undefined,
  windowActive: boolean,
): WindowVerdict | null {
  if (!windowActive) return null;
  if (!result) return "outside";
  return result.available ? "available" : "unavailable";
}

export type ArriveCheck = { ok: true } | { ok: false; message: string };

export const ARRIVE_PAST_MS = 5 * 60_000;
export const ARRIVE_FUTURE_MS = 90 * 24 * 60 * 60_000;

/** "Now" is injectable so the boundaries are testable without freezing the clock. */
export function validateArriveValue(value: string, now = Date.now()): ArriveCheck {
  const ms = value ? Date.parse(value) : Number.NaN;
  if (!Number.isFinite(ms)) return { ok: false, message: "Choose a valid arrival time." };
  if (ms < now - ARRIVE_PAST_MS) {
    return { ok: false, message: "Arrival time can't be more than 5 minutes in the past." };
  }
  if (ms > now + ARRIVE_FUTURE_MS) {
    return { ok: false, message: "Arrival time can't be more than 90 days ahead." };
  }
  return { ok: true };
}

export type WindowQueryLike = {
  startTime: string;
  duration: number;
  rateType: "hourly" | "daily" | "monthly";
  lat: number;
  lng: number;
};

/** The default a destination pick starts: arrive in 15 minutes, 2 hours, hourly. */
export function defaultWindowQuery(anchor: LatLng, now = Date.now()): WindowQueryLike {
  return {
    startTime: new Date(now + 15 * 60_000).toISOString(),
    duration: 2,
    rateType: "hourly",
    lat: anchor.lat,
    lng: anchor.lng,
  };
}

export type FitCandidate = { id: string; lat: number; lng: number; available: boolean };

/** At most `limit` available spaces, nearest to the anchor first; ties keep input order. */
export function nearestAvailablePoints(
  anchor: LatLng,
  candidates: readonly FitCandidate[],
  limit = 8,
): FitCandidate[] {
  const capped = Math.max(0, Math.floor(limit));
  return candidates
    .filter((candidate) => candidate.available)
    .map((candidate, index) => ({
      candidate,
      index,
      distance: haversineKm(anchor, candidate),
    }))
    .sort((a, b) => a.distance - b.distance || a.index - b.index)
    .slice(0, capped)
    .map(({ candidate }) => candidate);
}

/* ------------------------------------------------------------------ filters */
export type VehicleFilter = "all" | "car" | "bike" | "both";
export type RateFilter = "hourly" | "daily" | "monthly";

export type FilterableSlot = {
  vehicle_type: string;
  slot_type?: string | null;
  hourly_rate?: number;
  daily_rate?: number;
  monthly_rate?: number;
  rating?: number | null;
  status?: string | null;
  is_available?: boolean | null;
};

export type MapFilters = {
  vehicle: VehicleFilter;
  rate: RateFilter;
  /** Amenity column names that must all be true ("covered", "cctv", …). */
  amenities: readonly string[];
  /** Space-type keys; empty means every type. */
  slotTypes: readonly string[];
  /** The price bound, applied to the price shown on the pin. */
  maxPrice: number;
  /** Quick chip: only spaces open now (window verdict when a search is active, else host flag). */
  openNow?: boolean;
  /** Quick chip: minimum host rating, inclusive (4.5 → `rating >= 4.5`). Null/undefined = off. */
  minRating?: number | null;
};

/**
 * Window-search context for the map filters. With a window active, availability comes only
 * from the search's own verdict; a slot the search did not return is unknown (and so not
 * "open now"). Without a window the host's open flag is used instead.
 */
export type FilterContext<T extends FilterableSlot = FilterableSlot> = {
  windowActive: boolean;
  availableOf?: (slot: T) => boolean | null | undefined;
};

/** Dimensions that have their own toggle group and can be counted independently. */
export type FacetDim = "vehicle" | "slotTypes" | "amenities";

/** Space types default to standard when the column is null (same rule as the map). */
export const DEFAULT_SLOT_TYPE = "standard_car";

/** Inclusive minimum for the quick "★ 4.5+" rating chip. */
export const MIN_RATING_THRESHOLD = 4.5;
/** The same amenity key the Filter panel's Covered button toggles. */
export const COVERED_AMENITY = "covered";
/** The same space-type key the Filter panel's EV Charging Slot button toggles. */
export const EV_SLOT_TYPE = "ev";

const amenityOn = (slot: FilterableSlot, key: string) =>
  Boolean((slot as unknown as Record<string, unknown>)[key]);

/** Inclusive minimum rating; a missing or non-numeric rating counts as 0. */
export function minRatingFilter(
  slot: { rating?: number | null },
  minRating: number | null | undefined,
): boolean {
  if (minRating == null) return true;
  return (Number(slot.rating) || 0) >= minRating;
}

export type OpenNowSlot = { status?: string | null; is_available?: boolean | null };
export type OpenNowContext = { windowActive: boolean; available?: boolean | null };

/**
 * One rule for "Open Now" across chips, counts and lists. With a window search active only
 * the search's availability verdict decides (slots outside the results are unknown, never
 * open); with no window, the host's open flag and is_available decide.
 */
export function openNowPredicate(slot: OpenNowSlot, context: OpenNowContext): boolean {
  if (context.windowActive) return context.available === true;
  return slot.status === "open" && slot.is_available !== false;
}

/**
 * The one filtering rule for the map: vehicle, the price shown on the pin, space type,
 * amenities and the two quick-chip filters (Open Now, minimum rating). `skip` omits one of
 * the panel dimensions so the same rule can count "how many would match if I toggled this
 * on". A null price (a slot the search did not return) is never hidden by the price bound —
 * an unknown price is not an expensive price.
 */
export function matchesFilters<T extends FilterableSlot>(
  slot: T,
  filters: MapFilters,
  priceOf: (slot: T) => number | null,
  skip?: FacetDim,
  context?: FilterContext<T>,
): boolean {
  if (
    skip !== "vehicle" &&
    filters.vehicle !== "all" &&
    slot.vehicle_type !== filters.vehicle &&
    slot.vehicle_type !== "both"
  )
    return false;
  const price = priceOf(slot);
  if (price != null && price > filters.maxPrice) return false;
  if (
    skip !== "slotTypes" &&
    filters.slotTypes.length > 0 &&
    !filters.slotTypes.includes(slot.slot_type ?? DEFAULT_SLOT_TYPE)
  )
    return false;
  if (skip !== "amenities") {
    for (const key of filters.amenities) if (!amenityOn(slot, key)) return false;
  }
  if (
    filters.openNow &&
    !openNowPredicate(slot, {
      windowActive: context?.windowActive ?? false,
      available: context?.availableOf?.(slot),
    })
  )
    return false;
  if (!minRatingFilter(slot, filters.minRating)) return false;
  return true;
}

export type FacetCounts = {
  amenities: Record<string, number>;
  slotTypes: Record<string, number>;
  vehicles: Record<string, number>;
  rates: Record<string, number>;
};

export type FacetOptions = {
  amenityKeys: readonly string[];
  slotTypeKeys: readonly string[];
  rateKeys: readonly RateFilter[];
};

/**
 * Live counts for the filter labels ("CCTV (12)"): how many spaces would match with that
 * option picked, given every other active filter. Counts therefore follow the result set,
 * and toggling one option never zeroes its own label by construction.
 */
export function facetCounts<T extends FilterableSlot>(
  slots: readonly T[],
  filters: MapFilters,
  priceOf: (slot: T) => number | null,
  options: FacetOptions,
  context?: FilterContext<T>,
): FacetCounts {
  const passing = (skip?: FacetDim) =>
    slots.filter((slot) => matchesFilters(slot, filters, priceOf, skip, context));

  const counts: FacetCounts = { amenities: {}, slotTypes: {}, vehicles: {}, rates: {} };

  const withoutAmenities = passing("amenities");
  for (const key of options.amenityKeys) {
    counts.amenities[key] = withoutAmenities.filter((slot) => amenityOn(slot, key)).length;
  }

  const withoutTypes = passing("slotTypes");
  for (const key of options.slotTypeKeys) {
    counts.slotTypes[key] = withoutTypes.filter(
      (slot) => (slot.slot_type ?? DEFAULT_SLOT_TYPE) === key,
    ).length;
  }

  const withoutVehicle = passing("vehicle");
  const vehicleMatches = (slot: T, vehicle: VehicleFilter) =>
    vehicle === "all" || slot.vehicle_type === vehicle || slot.vehicle_type === "both";
  for (const vehicle of ["all", "car", "bike", "both"] as const) {
    counts.vehicles[vehicle] = withoutVehicle.filter((slot) =>
      vehicleMatches(slot, vehicle),
    ).length;
  }

  const priced = passing();
  for (const rate of options.rateKeys) {
    counts.rates[rate] = priced.filter(
      (slot) => Number((slot as unknown as Record<string, unknown>)[`${rate}_rate`]) > 0,
    ).length;
  }

  return counts;
}

/* ------------------------------------------------------------- quick chips */

/** Quick-filter chips. They all read and write the same state the Filter panel uses. */
export type QuickChip = "openNow" | "lowestPrice" | "covered" | "ev" | "rating45";

export type ActiveFilterInput = {
  vehicle: VehicleFilter;
  amenities: readonly string[];
  slotTypes: readonly string[];
  openNow?: boolean;
  minRating?: number | null;
  /** True once the driver has chosen a max price (a null choice means "untouched slider"). */
  maxPriceActive?: boolean;
};

/**
 * Number of active filter items shown on the Filter button: vehicle, each selected space
 * type, each selected amenity, a user-set max price, Open Now and minimum rating. The sort
 * (Lowest Price / Best match / Cheapest / Closest), the rate/price display mode and the
 * window/destination are not filters and are excluded.
 */
export function activeFilterCount(input: ActiveFilterInput): number {
  return (
    (input.vehicle !== "all" ? 1 : 0) +
    input.slotTypes.length +
    input.amenities.length +
    (input.maxPriceActive ? 1 : 0) +
    (input.openNow ? 1 : 0) +
    (input.minRating != null ? 1 : 0)
  );
}

export type ChipFilterState = {
  openNow: boolean;
  amenities: readonly string[];
  slotTypes: readonly string[];
  minRating: number | null;
  sortMode: MapSortMode;
};

export type ChipFilterPatch = {
  openNow?: boolean;
  amenities?: readonly string[];
  slotTypes?: readonly string[];
  minRating?: number | null;
  sortMode?: MapSortMode;
};

function toggledValue(list: readonly string[], value: string): readonly string[] {
  return list.includes(value) ? list.filter((item) => item !== value) : [...list, value];
}

/** Active state for each quick chip, derived from the same filter/sort state as the panel. */
export function chipStates(state: ChipFilterState): Record<QuickChip, boolean> {
  return {
    openNow: state.openNow,
    lowestPrice: state.sortMode === "price",
    covered: state.amenities.includes(COVERED_AMENITY),
    ev: state.slotTypes.includes(EV_SLOT_TYPE),
    rating45: state.minRating != null,
  };
}

/**
 * Toggle one quick chip into a patch for the existing filter/sort state. Covered and EV
 * toggle the exact amenity/space-type entries the Filter panel uses; Lowest Price is only
 * a sort toggle (`price` ↔ `best`); Open Now and ★ 4.5+ set the chip-only filter fields.
 * The returned patch contains only the changed field and never mutates the input.
 */
export function chipsToFilterPatch(chip: QuickChip, state: ChipFilterState): ChipFilterPatch {
  switch (chip) {
    case "openNow":
      return { openNow: !state.openNow };
    case "lowestPrice":
      return { sortMode: state.sortMode === "price" ? "best" : "price" };
    case "covered":
      return { amenities: toggledValue(state.amenities, COVERED_AMENITY) };
    case "ev":
      return { slotTypes: toggledValue(state.slotTypes, EV_SLOT_TYPE) };
    case "rating45":
      return { minRating: state.minRating == null ? MIN_RATING_THRESHOLD : null };
  }
}

/* -------------------------------------------------------- owner demand helpers */

export type ListingGapKey = "photos" | "access" | "height" | "reviews" | "availability";

/** One fixable listing gap: what is missing, what it costs, and the field to edit. */
export type ListingGap = {
  key: ListingGapKey;
  label: string;
  points: number;
  /** Column or surface the host has to fill in. */
  field: string;
};

export type ListingQuality = { score: number; gaps: ListingGap[] };

/** Source of truth for the cap is search.server.ts; that module is server-only. */
export const SEARCH_RESULT_CAP = 100;

/** Below this many comparable spaces a median is meaningless, so it is suppressed. */
export const MIN_COMPARABLES = 5;

/** A slot counts as "comparable" when its hourly rate is within this radius. */
export const COMPARABLE_RADIUS_KM = 1;

/** Availability older than this is flagged as stale advice for the host. */
export const AVAILABILITY_FRESH_DAYS = 30;

export const LISTING_GAP_POINTS: Record<ListingGapKey, number> = {
  photos: 30,
  reviews: 25,
  access: 20,
  height: 15,
  availability: 10,
};

/** Rounded median (rupees). Even counts average the middle pair. */
export function medianHourly(values: readonly number[]): number | null {
  const sorted = values.filter((value) => Number.isFinite(value)).sort((a, b) => a - b);
  if (sorted.length === 0) return null;
  const mid = Math.floor(sorted.length / 2);
  const value = sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
  return Math.round(value);
}

export type ListingQualityInput = {
  photos: readonly string[] | null | undefined;
  accessInstructions: string | null | undefined;
  heightLimitCm: number | null | undefined;
  reviews: number;
  /** Last time the host touched the opening-hours schedule, ISO string. */
  availabilityUpdatedAt: string | null | undefined;
  now?: Date;
};

/**
 * 0–100 listing-quality score with the specific gaps that cost points. Advice only: the
 * score never gates listing visibility (that stays approval + is_available).
 */
export function listingQuality(input: ListingQualityInput): ListingQuality {
  const now = input.now ?? new Date();
  const gaps: ListingGap[] = [];

  if (!input.photos || input.photos.length === 0) {
    gaps.push({
      key: "photos",
      label: "No photos",
      points: LISTING_GAP_POINTS.photos,
      field: "photos",
    });
  }
  if (!input.accessInstructions?.trim()) {
    gaps.push({
      key: "access",
      label: "No access instructions",
      points: LISTING_GAP_POINTS.access,
      field: "access_instructions",
    });
  }
  if (input.heightLimitCm == null) {
    gaps.push({
      key: "height",
      label: "No height limit",
      points: LISTING_GAP_POINTS.height,
      field: "height_limit_cm",
    });
  }
  if (!(input.reviews > 0)) {
    gaps.push({
      key: "reviews",
      label: "No reviews",
      points: LISTING_GAP_POINTS.reviews,
      field: "reviews",
    });
  }
  const updatedAt = input.availabilityUpdatedAt ? Date.parse(input.availabilityUpdatedAt) : NaN;
  const staleAfter = AVAILABILITY_FRESH_DAYS * 24 * 60 * 60 * 1000;
  if (!Number.isFinite(updatedAt) || now.getTime() - updatedAt > staleAfter) {
    gaps.push({
      key: "availability",
      label: `Availability not updated in ${AVAILABILITY_FRESH_DAYS} days`,
      points: LISTING_GAP_POINTS.availability,
      field: "slot_availability",
    });
  }

  // Lightest penalty first, so the host sees the cheapest fix at the top of the list.
  gaps.sort((a, b) => b.points - a.points || a.key.localeCompare(b.key));
  const score = Math.max(0, 100 - gaps.reduce((total, gap) => total + gap.points, 0));
  return { score, gaps };
}
