import { DURATION_LIMITS } from "@/lib/bookings.schema";
import { AMENITIES } from "@/lib/amenities";
import { SLOT_TYPE_LABELS } from "@/lib/pricing";
import { isValidDuration, type LatLng, type MapSortMode } from "@/lib/map-helpers";
import { localInput, parseLocalInput, type MapRate } from "@/lib/map-discovery";

export type { MapRate };

export type MapDestination = { lat: number; lng: number; label: string };

export type MapWindowQuery = {
  startTime: string;
  duration: number;
  rateType: MapRate;
  lat: number;
  lng: number;
};

export type MapVehicleFilter = "all" | "car" | "bike" | "both";

export type MapViewMode = "map" | "list";

/**
 * The validated URL shape for /map. Keys are short so shared links stay readable; only
 * user-chosen search state and the public slot id are stored — never a private address,
 * exact slot coordinates, user details, or tokens.
 */
export type MapUrlSearch = {
  /** Destination label (user-selected place). */
  q?: string;
  /** Destination coordinates (the searched place, not any slot's private position). */
  lat?: number;
  lng?: number;
  /** Form arrival value, local datetime (`YYYY-MM-DDTHH:mm`), when it differs from the default. */
  arrive?: string;
  /** Form duration, when it differs from the rate default. */
  dur?: number;
  rate?: MapRate;
  /** Active window start (ISO) — present only when a window search is active. */
  win?: string;
  /** Active window anchor. */
  wlat?: number;
  wlng?: number;
  vehicle?: "car" | "bike" | "both";
  /** Comma-separated amenity keys (covered, cctv, disabled_access). */
  amen?: string;
  /** Comma-separated slot type keys (ev, suv, ...). */
  types?: string;
  max?: number;
  open?: 1;
  rating?: number;
  sort?: MapSortMode;
  view?: MapViewMode;
  /** Public slot id of the selected space. */
  slot?: string;
};

/** Everything the URL persists, in the same form the page state uses. */
export type MapDiscoveryUrlState = {
  destination: MapDestination | null;
  arrive: string;
  /** Mount-time default arrival; only a changed value is written to the URL. */
  defaultArrive: string;
  length: number;
  rate: MapRate;
  win: MapWindowQuery | null;
  vehicle: MapVehicleFilter;
  amenities: string[];
  slotTypes: string[];
  maxPriceChoice: number | null;
  openNow: boolean;
  minRating: number | null;
  sortMode: MapSortMode;
  view: MapViewMode;
  selectedSlotId: string | null;
};

const RATES: readonly MapRate[] = ["hourly", "daily", "monthly"];
const SORTS: readonly MapSortMode[] = ["best", "price", "distance"];
const VIEWS: readonly MapViewMode[] = ["map", "list"];
const VEHICLES: readonly ("car" | "bike" | "both")[] = ["car", "bike", "both"];
const AMENITY_KEYS = new Set<string>(AMENITIES.map((a) => a.key));
const SLOT_TYPE_KEYS = new Set(Object.keys(SLOT_TYPE_LABELS));
const SLOT_ID_RE = /^[A-Za-z0-9_-]{1,80}$/;
const MAX_LABEL_CHARS = 160;
const MAX_PRICE_CAP = 1_000_000;

/** Default duration for a rate (hourly = 2 hours, daily = 1 day, monthly = 1 month). */
export function defaultLengthForRate(rate: MapRate): number {
  return rate === "hourly" ? 2 : 1;
}

function asString(value: unknown): string | null {
  if (typeof value === "string") return value;
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return null;
}

function asNumber(value: unknown): number | null {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  const parsed = Number(trimmed);
  return Number.isFinite(parsed) ? parsed : null;
}

function validLat(value: unknown): number | null {
  const n = asNumber(value);
  return n != null && n >= -90 && n <= 90 ? n : null;
}

function validLng(value: unknown): number | null {
  const n = asNumber(value);
  return n != null && n >= -180 && n <= 180 ? n : null;
}

function validRate(value: unknown): MapRate | null {
  const s = asString(value);
  return s && (RATES as readonly string[]).includes(s) ? (s as MapRate) : null;
}

function validEnum<T extends string>(value: unknown, allowed: readonly T[]): T | null {
  const s = asString(value);
  return s && (allowed as readonly string[]).includes(s) ? (s as T) : null;
}

function parseKeyList(value: unknown, allowed: Set<string>): string[] | null {
  const s = asString(value);
  if (!s) return null;
  const keys = [
    ...new Set(
      s
        .split(",")
        .map((k) => k.trim())
        .filter((k) => allowed.has(k)),
    ),
  ].sort();
  return keys.length > 0 ? keys : null;
}

function normalizeIso(value: unknown): string | null {
  const s = asString(value);
  if (!s || s.length > 64) return null;
  const ms = Date.parse(s);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
}

/**
 * Validate and normalise raw router search params. Missing, malformed and unsupported
 * values are simply dropped — the page then uses its defaults. Valid values are kept
 * exactly as parsed (no filters are ever inferred or cleared here).
 */
export function parseMapSearch(raw: unknown): MapUrlSearch {
  const input = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const out: MapUrlSearch = {};

  const qRaw = asString(input.q)?.trim();
  const lat = validLat(input.lat);
  const lng = validLng(input.lng);
  if (qRaw && lat != null && lng != null) {
    out.q = qRaw.slice(0, MAX_LABEL_CHARS);
    out.lat = lat;
    out.lng = lng;
  }

  const rate = validRate(input.rate);
  if (rate) out.rate = rate;
  const effectiveRate = rate ?? "hourly";

  const win = normalizeIso(input.win);
  if (win) {
    out.win = win;
    const wlat = validLat(input.wlat);
    const wlng = validLng(input.wlng);
    if (wlat != null) out.wlat = wlat;
    if (wlng != null) out.wlng = wlng;
  }

  const arrive = asString(input.arrive);
  if (arrive && parseLocalInput(arrive)) out.arrive = arrive;

  const dur = asNumber(input.dur);
  if (dur != null && isValidDuration(dur, DURATION_LIMITS[effectiveRate])) out.dur = dur;

  const vehicle = validEnum(input.vehicle, VEHICLES);
  if (vehicle) out.vehicle = vehicle;

  const amen = parseKeyList(input.amen, AMENITY_KEYS);
  if (amen) out.amen = amen.join(",");
  const types = parseKeyList(input.types, SLOT_TYPE_KEYS);
  if (types) out.types = types.join(",");

  const max = asNumber(input.max);
  if (max != null && max > 0 && max <= MAX_PRICE_CAP) out.max = max;

  const open = asString(input.open);
  if (open === "1") out.open = 1;

  const rating = asNumber(input.rating);
  if (rating != null && rating >= 1 && rating <= 5) out.rating = rating;

  const sort = validEnum(input.sort, SORTS);
  if (sort && sort !== "best") out.sort = sort;
  const view = validEnum(input.view, VIEWS);
  if (view && view !== "map") out.view = view;

  const slot = asString(input.slot)?.trim();
  if (slot && SLOT_ID_RE.test(slot)) out.slot = slot;

  return out;
}

/**
 * Build the minimal URL params for the current state. Defaults are omitted (a clean
 * `/map` stays clean); date/duration are written only when changed or when a window search
 * is active, in which case the active window start is the source of truth.
 */
export function buildMapSearchParams(state: MapDiscoveryUrlState): MapUrlSearch {
  const out: MapUrlSearch = {};
  const dest = state.destination;
  if (
    dest &&
    dest.label.trim() &&
    Number.isFinite(dest.lat) &&
    dest.lat >= -90 &&
    dest.lat <= 90 &&
    Number.isFinite(dest.lng) &&
    dest.lng >= -180 &&
    dest.lng <= 180
  ) {
    out.q = dest.label.trim().slice(0, MAX_LABEL_CHARS);
    out.lat = dest.lat;
    out.lng = dest.lng;
  }

  const rate = (RATES as readonly string[]).includes(state.rate) ? state.rate : "hourly";
  if (rate !== "hourly") out.rate = rate;

  const winStart = state.win ? normalizeIso(state.win.startTime) : null;
  if (state.win && winStart) {
    out.win = winStart;
    if (Number.isFinite(state.win.lat) && state.win.lat >= -90 && state.win.lat <= 90) {
      out.wlat = state.win.lat;
    }
    if (Number.isFinite(state.win.lng) && state.win.lng >= -180 && state.win.lng <= 180) {
      out.wlng = state.win.lng;
    }
  } else if (
    state.arrive &&
    state.arrive !== state.defaultArrive &&
    parseLocalInput(state.arrive)
  ) {
    out.arrive = state.arrive;
  }

  const defaultLength = defaultLengthForRate(rate);
  if (
    Number.isFinite(state.length) &&
    state.length !== defaultLength &&
    isValidDuration(state.length, DURATION_LIMITS[rate])
  ) {
    out.dur = state.length;
  }

  if (state.vehicle !== "all") out.vehicle = state.vehicle;
  const amen = [...new Set(state.amenities.filter((k) => AMENITY_KEYS.has(k)))].sort();
  if (amen.length > 0) out.amen = amen.join(",");
  const types = [...new Set(state.slotTypes.filter((k) => SLOT_TYPE_KEYS.has(k)))].sort();
  if (types.length > 0) out.types = types.join(",");

  if (
    state.maxPriceChoice != null &&
    Number.isFinite(state.maxPriceChoice) &&
    state.maxPriceChoice > 0 &&
    state.maxPriceChoice <= MAX_PRICE_CAP
  ) {
    out.max = state.maxPriceChoice;
  }
  if (state.openNow) out.open = 1;
  if (state.minRating != null && state.minRating >= 1 && state.minRating <= 5) {
    out.rating = state.minRating;
  }
  if (state.sortMode !== "best") out.sort = state.sortMode;
  if (state.view !== "map") out.view = state.view;
  if (state.selectedSlotId && SLOT_ID_RE.test(state.selectedSlotId)) {
    out.slot = state.selectedSlotId;
  }
  return out;
}

/** Stable key for comparing a parsed URL with the params built from state. */
export function mapSearchKey(search: MapUrlSearch): string {
  const params = new URLSearchParams();
  for (const key of Object.keys(search).sort()) {
    const value = search[key as keyof MapUrlSearch];
    if (value === undefined || value === null) continue;
    params.set(key, String(value));
  }
  return params.toString();
}

export type MapInitialStateOptions = {
  /** Mount-time default arrival, used when the URL carries no arrival/window. */
  defaultArrive: string;
  /** Search anchor fallback when a window has no wlat/wlng and no destination. */
  fallback: LatLng;
};

/**
 * Turn validated URL params into initial page state. The selected slot id is kept even
 * when the URL's filters would hide that slot — the page resolves it from the full visible
 * slot list, opens the details, and shows an "outside your active filters" notice without
 * touching the filters. A selected-slot link with `view=list` opens the map/sheet view so
 * the details are actually shown; the URL sync then writes the effective view.
 */
export function initialStateFromSearch(
  search: MapUrlSearch | Record<string, unknown>,
  { defaultArrive, fallback }: MapInitialStateOptions,
): MapDiscoveryUrlState {
  const parsed = parseMapSearch(search);
  const rate = parsed.rate ?? "hourly";
  const defaultLength = defaultLengthForRate(rate);
  const destination: MapDestination | null =
    parsed.q && parsed.lat != null && parsed.lng != null
      ? { lat: parsed.lat, lng: parsed.lng, label: parsed.q }
      : null;

  const winStart = parsed.win ? Date.parse(parsed.win) : Number.NaN;
  const win: MapWindowQuery | null = Number.isFinite(winStart)
    ? {
        startTime: new Date(winStart).toISOString(),
        duration: parsed.dur ?? defaultLength,
        rateType: rate,
        lat: parsed.wlat ?? destination?.lat ?? fallback.lat,
        lng: parsed.wlng ?? destination?.lng ?? fallback.lng,
      }
    : null;

  const arrive = win ? localInput(Date.parse(win.startTime)) : (parsed.arrive ?? defaultArrive);
  const length = win ? win.duration : (parsed.dur ?? defaultLength);

  const selectedSlotId = parsed.slot ?? null;
  const requestedView = parsed.view ?? "map";
  // A selected-slot deep link must actually open the details; the sheet lives in the map
  // view, so a link that also says view=list is opened on the map instead of silently
  // dropping the selection (only the view is normalised — the user's filters are intact).
  const view: MapViewMode = selectedSlotId && requestedView === "list" ? "map" : requestedView;

  return {
    destination,
    arrive,
    defaultArrive,
    length,
    rate,
    win,
    vehicle: parsed.vehicle ?? "all",
    amenities: parsed.amen ? parsed.amen.split(",") : [],
    slotTypes: parsed.types ? parsed.types.split(",") : [],
    maxPriceChoice: parsed.max ?? null,
    openNow: parsed.open === 1,
    minRating: parsed.rating ?? null,
    sortMode: parsed.sort ?? "best",
    view,
    selectedSlotId,
  };
}
