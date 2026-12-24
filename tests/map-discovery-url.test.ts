import { describe, expect, it } from "vitest";
import {
  buildMapSearchParams,
  defaultLengthForRate,
  initialStateFromSearch,
  mapSearchKey,
  parseMapSearch,
  type MapDiscoveryUrlState,
  type MapUrlSearch,
} from "../src/lib/map-discovery-url";
import { localInput, parseLocalInput } from "../src/lib/map-discovery";
import { isValidDuration } from "../src/lib/map-helpers";
import { DURATION_LIMITS } from "../src/lib/bookings.schema";

const FALLBACK = { lat: 13.05, lng: 80.24 };
const DEFAULT_ARRIVE = "2026-12-24T10:15";
const EMPTY_STATE: MapDiscoveryUrlState = {
  destination: null,
  arrive: DEFAULT_ARRIVE,
  defaultArrive: DEFAULT_ARRIVE,
  length: 2,
  rate: "hourly",
  win: null,
  vehicle: "all",
  amenities: [],
  slotTypes: [],
  maxPriceChoice: null,
  openNow: false,
  minRating: null,
  sortMode: "best",
  view: "map",
  selectedSlotId: null,
};

function state(patch: Partial<MapDiscoveryUrlState>): MapDiscoveryUrlState {
  return { ...EMPTY_STATE, ...patch };
}

function init(search: MapUrlSearch | Record<string, unknown>) {
  return initialStateFromSearch(search, { defaultArrive: DEFAULT_ARRIVE, fallback: FALLBACK });
}

/* ------------------------------------------------------------------- parsing */

describe("parseMapSearch", () => {
  it("returns an empty object for missing/empty/non-object input", () => {
    expect(parseMapSearch(undefined)).toEqual({});
    expect(parseMapSearch(null)).toEqual({});
    expect(parseMapSearch("")).toEqual({});
    expect(parseMapSearch([])).toEqual({});
    expect(parseMapSearch(42)).toEqual({});
  });

  it("keeps valid destination, window, filters, sort/view and slot values", () => {
    const parsed = parseMapSearch({
      q: "Periyar Nagar, Chennai",
      lat: "13.11",
      lng: 80.23,
      rate: "daily",
      win: "2030-01-15T05:30:00.000Z",
      wlat: 13.1,
      wlng: 80.2,
      arrive: "2030-01-15T11:00",
      dur: 3,
      vehicle: "car",
      amen: "cctv,covered",
      types: "ev,standard_car",
      max: "500",
      open: "1",
      rating: "4.5",
      sort: "price",
      view: "list",
      slot: "slot-abc_123",
    });
    expect(parsed).toEqual({
      q: "Periyar Nagar, Chennai",
      lat: 13.11,
      lng: 80.23,
      rate: "daily",
      win: "2030-01-15T05:30:00.000Z",
      wlat: 13.1,
      wlng: 80.2,
      arrive: "2030-01-15T11:00",
      dur: 3,
      vehicle: "car",
      amen: "cctv,covered",
      types: "ev,standard_car",
      max: 500,
      open: 1,
      rating: 4.5,
      sort: "price",
      view: "list",
      slot: "slot-abc_123",
    });
  });

  it("drops malformed and unsupported values individually", () => {
    const parsed = parseMapSearch({
      q: "Nowhere",
      lat: "999",
      lng: 80.2,
      arrive: "2026-02-31T10:00",
      dur: "0.3",
      rate: "weekly",
      win: "not-a-date",
      wlat: "200",
      wlng: "abc",
      vehicle: "truck",
      amen: "cctv,bogus,covered",
      types: "ev,bogus",
      max: "-10",
      open: "yes",
      rating: "9",
      sort: "fastest",
      view: "grid",
      slot: "../../etc/passwd",
    });
    expect(parsed).toEqual({
      // only the valid members of the multi-value lists survive, sorted
      amen: "cctv,covered",
      types: "ev",
    });
    // Nothing about destination accepted when one coordinate is invalid.
    expect(parsed.q).toBeUndefined();
    expect(parsed.lat).toBeUndefined();
    expect(parsed.lng).toBeUndefined();
  });

  it("requires q + both valid coordinates for a destination", () => {
    expect(parseMapSearch({ q: "Anna Nagar", lat: 13.1 })).toEqual({});
    expect(parseMapSearch({ lat: 13.1, lng: 80.2 })).toEqual({});
    expect(parseMapSearch({ q: "  ", lat: 13.1, lng: 80.2 })).toEqual({});
    expect(parseMapSearch({ q: "  Anna Nagar  ", lat: 13.1, lng: 80.2 })).toEqual({
      q: "Anna Nagar",
      lat: 13.1,
      lng: 80.2,
    });
  });

  it("validates dur against the parsed rate (or hourly when rate is invalid)", () => {
    expect(parseMapSearch({ rate: "daily", dur: "3" }).dur).toBe(3);
    expect(parseMapSearch({ rate: "daily", dur: "0.5" }).dur).toBeUndefined();
    expect(parseMapSearch({ rate: "hourly", dur: "0.5" }).dur).toBe(0.5);
    expect(parseMapSearch({ rate: "hourly", dur: "7.3" }).dur).toBeUndefined();
    expect(parseMapSearch({ rate: "weekly", dur: "3" })).toEqual({ dur: 3 });
    expect(parseMapSearch({ rate: "weekly", dur: "1.3" })).toEqual({});
  });

  it("only writes non-default sort/view (normalised by parse) and validates slot ids", () => {
    expect(parseMapSearch({ sort: "best", view: "map" })).toEqual({});
    expect(parseMapSearch({ sort: "distance" })).toEqual({ sort: "distance" });
    expect(parseMapSearch({ view: "list" })).toEqual({ view: "list" });
    expect(parseMapSearch({ slot: "abc-123" })).toEqual({ slot: "abc-123" });
    expect(parseMapSearch({ slot: "a b" })).toEqual({});
    expect(parseMapSearch({ slot: "x".repeat(81) })).toEqual({});
  });

  it("caps the destination label length and normalises the window start to ISO", () => {
    const long = "A".repeat(300);
    expect(parseMapSearch({ q: long, lat: 13, lng: 80 }).q).toHaveLength(160);
    expect(parseMapSearch({ win: "2030-01-15T11:00:00+05:30" }).win).toBe(
      "2030-01-15T05:30:00.000Z",
    );
  });

  it("ignores unexpected/private keys entirely", () => {
    expect(
      parseMapSearch({
        full_address: "12 Private Street",
        access_instructions: "Gate code 1234",
        lat_exact: 13.05,
        token: "secret",
        email: "a@b.c",
      }),
    ).toEqual({});
  });
});

/* ------------------------------------------------------------------- building */

describe("buildMapSearchParams", () => {
  it("omits every default so a clean map URL stays clean", () => {
    expect(buildMapSearchParams(EMPTY_STATE)).toEqual({});
  });

  it("writes only non-default search/filter/sort/view/slot state", () => {
    const built = buildMapSearchParams(
      state({
        destination: { lat: 13.11, lng: 80.23, label: "Periyar Nagar, Chennai" },
        arrive: "2026-12-24T11:30",
        length: 3,
        rate: "hourly",
        vehicle: "car",
        amenities: ["covered", "cctv"],
        slotTypes: ["ev"],
        maxPriceChoice: 450,
        openNow: true,
        minRating: 4.5,
        sortMode: "price",
        view: "list",
        selectedSlotId: "slot-abc",
      }),
    );
    expect(built).toEqual({
      q: "Periyar Nagar, Chennai",
      lat: 13.11,
      lng: 80.23,
      arrive: "2026-12-24T11:30",
      dur: 3,
      vehicle: "car",
      amen: "cctv,covered",
      types: "ev",
      max: 450,
      open: 1,
      rating: 4.5,
      sort: "price",
      view: "list",
      slot: "slot-abc",
    });
  });

  it("uses the active window start as the source of truth (no separate arrive)", () => {
    const startIso = "2030-01-15T05:30:00.000Z";
    const built = buildMapSearchParams(
      state({
        destination: { lat: 13.11, lng: 80.23, label: "Anna Nagar" },
        arrive: "2030-01-15T11:00",
        length: 3,
        rate: "daily",
        win: { startTime: startIso, duration: 3, rateType: "daily", lat: 13.12, lng: 80.25 },
      }),
    );
    expect(built).toMatchObject({
      q: "Anna Nagar",
      rate: "daily",
      win: startIso,
      wlat: 13.12,
      wlng: 80.25,
      dur: 3,
    });
    expect(built.arrive).toBeUndefined();
  });

  it("writes the changed arrival when no window is active and omits the default", () => {
    expect(buildMapSearchParams(state({ arrive: "2026-12-24T10:15" })).arrive).toBeUndefined();
    expect(buildMapSearchParams(state({ arrive: "2026-12-24T12:00" })).arrive).toBe(
      "2026-12-24T12:00",
    );
    // Invalid arrival never reaches the URL.
    expect(buildMapSearchParams(state({ arrive: "garbage" })).arrive).toBeUndefined();
  });

  it("sanitises filters and enforces bounds before writing", () => {
    const built = buildMapSearchParams(
      state({
        vehicle: "car",
        amenities: ["covered", "bogus" as never, "covered"],
        slotTypes: ["ev", "bogus" as never, "ev"],
        maxPriceChoice: 0,
        minRating: 9,
        sortMode: "best",
        view: "map",
        selectedSlotId: "bad slot id",
        rate: "weekly" as never,
        arrive: "2026-12-24T10:15",
      }),
    );
    expect(built).toEqual({
      vehicle: "car",
      amen: "covered",
      types: "ev",
    });
    expect(built.max).toBeUndefined();
    expect(built.rating).toBeUndefined();
    expect(built.slot).toBeUndefined();
  });

  it("never writes a destination without valid coordinates or a label", () => {
    expect(
      buildMapSearchParams(state({ destination: { lat: Number.NaN, lng: 80, label: "X" } })),
    ).toEqual({});
    expect(buildMapSearchParams(state({ destination: { lat: 13, lng: 80, label: "  " } }))).toEqual(
      {},
    );
  });

  it("only emits the allow-listed URL keys", () => {
    const built = buildMapSearchParams(
      state({
        destination: { lat: 13, lng: 80, label: "X" },
        win: {
          startTime: "2030-01-15T05:30:00.000Z",
          duration: 2,
          rateType: "hourly",
          lat: 13,
          lng: 80,
        },
        selectedSlotId: "slot-a",
        maxPriceChoice: 100,
        openNow: true,
      }),
    );
    expect(Object.keys(built).sort()).toEqual(
      ["lat", "lng", "max", "open", "q", "slot", "win", "wlat", "wlng"].sort(),
    );
  });
});

/* --------------------------------------------------------- round trips & init */

describe("build → parse → initial state round trips", () => {
  it("round-trips a rich non-window state", () => {
    const original = state({
      destination: { lat: 13.11, lng: 80.23, label: "Periyar Nagar, Chennai" },
      arrive: "2026-12-24T12:00",
      length: 4,
      rate: "hourly",
      vehicle: "bike",
      amenities: ["cctv", "covered"],
      slotTypes: ["ev", "two_wheeler"],
      maxPriceChoice: 300,
      openNow: true,
      minRating: 4.5,
      sortMode: "distance",
      view: "list",
      selectedSlotId: "slot-1",
    });
    const built = buildMapSearchParams(original);
    const back = initialStateFromSearch(built, {
      defaultArrive: DEFAULT_ARRIVE,
      fallback: FALLBACK,
    });
    // A selected-slot deep link opened with view=list is normalised to the map view so the
    // sheet can actually open; all filters/search/sort are preserved.
    expect(back).toEqual({ ...original, view: "map" });
  });

  it("round-trips a no-selection list state untouched", () => {
    const original = state({ view: "list", sortMode: "price", vehicle: "car" });
    const built = buildMapSearchParams(original);
    const back = initialStateFromSearch(built, {
      defaultArrive: DEFAULT_ARRIVE,
      fallback: FALLBACK,
    });
    expect(back).toEqual(original);
  });

  it("round-trips an active window, deriving the form arrival from the window start", () => {
    const startIso = new Date(2026, 11, 24, 11, 30).toISOString();
    const original = state({
      destination: { lat: 13.11, lng: 80.23, label: "Anna Nagar" },
      arrive: localInput(Date.parse(startIso)),
      length: 3,
      rate: "daily",
      win: { startTime: startIso, duration: 3, rateType: "daily", lat: 13.11, lng: 80.23 },
      vehicle: "car",
    });
    const built = buildMapSearchParams(original);
    const back = initialStateFromSearch(built, {
      defaultArrive: DEFAULT_ARRIVE,
      fallback: FALLBACK,
    });
    expect(back.win).toEqual(original.win);
    expect(back.arrive).toBe(localInput(Date.parse(startIso)));
    expect(back.length).toBe(3);
    expect(back.rate).toBe("daily");
    expect(back.destination).toEqual(original.destination);
    expect(back.vehicle).toBe("car");
    expect(parseLocalInput(back.arrive)).not.toBeNull();
  });

  it("keeps a deep-linked selected slot together with filters that hide it", () => {
    // rating=5 + max=1 would hide almost any slot; the URL still carries both filters + slot.
    const back = init({
      slot: "slot-deep",
      max: 1,
      rating: 5,
      open: 1,
      amen: "covered",
      vehicle: "car",
      sort: "price",
      view: "map",
    });
    expect(back.selectedSlotId).toBe("slot-deep");
    expect(back.maxPriceChoice).toBe(1);
    expect(back.minRating).toBe(5);
    expect(back.openNow).toBe(true);
    expect(back.amenities).toEqual(["covered"]);
    expect(back.vehicle).toBe("car");
    expect(back.sortMode).toBe("price");
    // Building again keeps the same filters + slot — nothing is silently rewritten.
    expect(buildMapSearchParams(back)).toMatchObject({
      slot: "slot-deep",
      max: 1,
      rating: 5,
      open: 1,
      amen: "covered",
      vehicle: "car",
      sort: "price",
    });
  });

  it("normalises a selected-slot link with view=list to the map view, leaving filters alone", () => {
    const back = init({ slot: "slot-1", view: "list", max: 250, sort: "distance" });
    expect(back.view).toBe("map");
    expect(back.selectedSlotId).toBe("slot-1");
    expect(back.maxPriceChoice).toBe(250);
    expect(back.sortMode).toBe("distance");
    // Without a slot, list view is preserved.
    expect(init({ view: "list" }).view).toBe("list");
  });

  it("falls back to the mount default arrival when the URL has none", () => {
    expect(init({}).arrive).toBe(DEFAULT_ARRIVE);
    expect(init({ arrive: "2026-12-24T12:00" }).arrive).toBe("2026-12-24T12:00");
    expect(init({ arrive: "bad" }).arrive).toBe(DEFAULT_ARRIVE);
  });

  it("uses the destination or fallback anchor for a window without wlat/wlng", () => {
    const start = "2030-01-15T05:30:00.000Z";
    expect(init({ win: start }).win).toMatchObject({ lat: FALLBACK.lat, lng: FALLBACK.lng });
    expect(init({ win: start, q: "Anna Nagar", lat: 13.11, lng: 80.23 }).win).toMatchObject({
      lat: 13.11,
      lng: 80.23,
    });
    expect(init({ win: start, wlat: 13.2, wlng: 80.3 }).win).toMatchObject({
      lat: 13.2,
      lng: 80.3,
    });
  });

  it("handles missing and malformed URL values with defaults", () => {
    const back = init({
      rate: "weekly",
      dur: "0.3",
      arrive: "x",
      win: "nope",
      max: "abc",
      slot: "!!",
    });
    expect(back).toEqual({
      ...EMPTY_STATE,
      arrive: DEFAULT_ARRIVE,
    });
  });

  it("keeps a window active only when its start parses and the duration is valid", () => {
    expect(init({ win: "2030-01-15T05:30:00.000Z", dur: 0.5 }).win?.duration).toBe(0.5);
    expect(init({ win: "2030-01-15T05:30:00.000Z", dur: 7.3 }).win?.duration).toBe(
      defaultLengthForRate("hourly"),
    );
    expect(init({ win: "nope", dur: 3 }).win).toBeNull();
    expect(init({ win: "nope", dur: 3 }).length).toBe(3);
  });
});

/* ------------------------------------------------------------------- keys */

describe("mapSearchKey", () => {
  it("is stable across key insertion order and ignores undefined", () => {
    const a: MapUrlSearch = {
      q: "Anna Nagar",
      lat: 13.11,
      lng: 80.23,
      sort: "price",
      view: "list",
    };
    const b: MapUrlSearch = {
      view: "list",
      sort: "price",
      lng: 80.23,
      lat: 13.11,
      q: "Anna Nagar",
    };
    expect(mapSearchKey(a)).toBe(mapSearchKey(b));
    expect(mapSearchKey(a)).not.toBe(mapSearchKey({ ...a, sort: "distance" }));
    expect(mapSearchKey({})).toBe("");
  });

  it("distinguishes default omission from explicit values", () => {
    expect(mapSearchKey(buildMapSearchParams(EMPTY_STATE))).toBe("");
    expect(mapSearchKey(buildMapSearchParams(state({ arrive: DEFAULT_ARRIVE })))).toBe("");
    expect(mapSearchKey(buildMapSearchParams(state({ arrive: "2026-12-24T12:00" })))).toContain(
      "arrive=",
    );
  });
});

/* ------------------------------------------------------------------- sanity */

describe("duration defaults match the existing booking limits", () => {
  it("uses durations accepted by DURATION_LIMITS", () => {
    for (const rate of ["hourly", "daily", "monthly"] as const) {
      const len = defaultLengthForRate(rate);
      expect(isValidDuration(len, DURATION_LIMITS[rate])).toBe(true);
    }
  });
});
