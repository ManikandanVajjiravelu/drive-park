import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { distanceLabel, priceSliderRange } from "../src/lib/google-maps";
import {
  COMPARABLE_RADIUS_KM,
  DEFAULT_SLOT_TYPE,
  MIN_COMPARABLES,
  SEARCH_RESULT_CAP,
  VIEWPORT_TOLERANCE_M,
  buildDirectionsUrl,
  defaultWindowQuery,
  detectDirectionsPlatform,
  facetCounts,
  haversineKm,
  isValidDuration,
  listingQuality,
  matchesFilters,
  medianHourly,
  nearestAvailablePoints,
  sortForMap,
  validateArriveValue,
  viewportMoved,
  walkMinutes,
  walkTimeLabel,
  windowVerdict,
  type MapFilters,
  type Rankable,
} from "../src/lib/map-helpers";

const slots = [
  { hourly_rate: 25, daily_rate: 200, monthly_rate: 3500 },
  { hourly_rate: 55, daily_rate: 420, monthly_rate: 8500 },
];

describe("price slider range", () => {
  it("max covers the highest rate of each type so nothing is hidden", () => {
    expect(priceSliderRange(slots, "hourly")).toEqual({ min: 10, max: 60, step: 10 });
    expect(priceSliderRange(slots, "daily").max).toBe(450);
    expect(priceSliderRange(slots, "monthly").max).toBe(8500);
    for (const r of ["hourly", "daily", "monthly"] as const) {
      const { max } = priceSliderRange(slots, r);
      expect(slots.every((s) => s[`${r}_rate`] <= max)).toBe(true);
    }
  });
  it("handles no slots", () => {
    expect(priceSliderRange([], "monthly").max).toBe(500);
  });
});

describe("distance label", () => {
  it("rounds to 0.5 km below 5 km and 1 km above", () => {
    expect(distanceLabel(0.1)).toBe("about 0.5 km");
    expect(distanceLabel(0.74)).toBe("about 0.5 km");
    expect(distanceLabel(0.76)).toBe("about 1 km");
    expect(distanceLabel(2.3)).toBe("about 2.5 km");
    expect(distanceLabel(4.9)).toBe("about 5 km");
    expect(distanceLabel(5)).toBe("about 5 km");
    expect(distanceLabel(12.6)).toBe("about 13 km");
  });
});

/* ---------------------------------------------------------------- geography */

describe("viewport tolerance", () => {
  const chennai = { lat: 13.05, lng: 80.24 };

  it("ignores sub-50 m jitter from the idle event", () => {
    // ~33 m north.
    const jitter = { lat: chennai.lat + 0.0003, lng: chennai.lng };
    expect(haversineKm(chennai, jitter) * 1000).toBeLessThan(VIEWPORT_TOLERANCE_M);
    expect(viewportMoved(jitter, chennai)).toBe(false);
  });

  it("offers a new search once the camera moved clearly", () => {
    // ~111 m north.
    const panned = { lat: chennai.lat + 0.001, lng: chennai.lng };
    expect(viewportMoved(panned, chennai)).toBe(true);
  });

  it("stays quiet before the first search", () => {
    expect(viewportMoved(chennai, null)).toBe(false);
    expect(viewportMoved(null, chennai)).toBe(false);
  });

  it("honours a caller tolerance", () => {
    const panned = { lat: chennai.lat + 0.001, lng: chennai.lng };
    expect(viewportMoved(panned, chennai, 500)).toBe(false);
  });
});

describe("walk time label", () => {
  it("ceil at 80 m per minute with a one-minute floor", () => {
    expect(walkMinutes(0)).toBe(1);
    expect(walkMinutes(1)).toBe(1);
    expect(walkMinutes(80)).toBe(1);
    expect(walkMinutes(81)).toBe(2);
    expect(walkMinutes(400)).toBe(5);
    expect(walkMinutes(401)).toBe(6);
  });

  it("labels short distances in metres, with 'about' and walk minutes", () => {
    expect(walkTimeLabel(400, "Phoenix Mall")).toBe("~400m - about 5 min walk to Phoenix Mall");
    expect(walkTimeLabel(400, null)).toBe("~400m - about 5 min walk");
    expect(walkTimeLabel(400, "   ")).toBe("~400m - about 5 min walk");
  });

  it("rounds to the nearest 50 m and never rounds a real distance to zero", () => {
    expect(walkTimeLabel(0)).toBe("~50m - about 1 min walk");
    expect(walkTimeLabel(320)).toBe("~300m - about 4 min walk");
    expect(walkTimeLabel(430)).toBe("~450m - about 6 min walk");
  });

  it("switches to kilometres with no walking time beyond 1.2 km", () => {
    expect(walkTimeLabel(1200)).toBe("~1200m - about 15 min walk");
    expect(walkTimeLabel(1201)).toBe("~1.2 km");
    expect(walkTimeLabel(1500, "Phoenix Mall")).toBe("~1.5 km to Phoenix Mall");
    expect(walkTimeLabel(32_000)).toBe("~32.0 km");
  });

  it("has no label for an unknown distance", () => {
    expect(walkTimeLabel(null, "Phoenix Mall")).toBeNull();
    expect(walkTimeLabel(undefined)).toBeNull();
    expect(walkTimeLabel(-1)).toBeNull();
    expect(walkTimeLabel(Number.NaN)).toBeNull();
    expect(walkTimeLabel(Number.POSITIVE_INFINITY)).toBeNull();
    expect(walkMinutes(Number.NaN)).toBeNull();
    expect(walkMinutes(-3)).toBeNull();
  });
});

describe("directions URL", () => {
  it("returns empty for missing or invalid coordinates", () => {
    expect(buildDirectionsUrl(null, 80.2, "X", "other")).toBe("");
    expect(buildDirectionsUrl(13.05, undefined, "X", "other")).toBe("");
    expect(buildDirectionsUrl(Number.NaN, 80.2, "X", "other")).toBe("");
    expect(buildDirectionsUrl(Number.POSITIVE_INFINITY, 80.2, "X", "other")).toBe("");
  });

  it("builds the Google Directions URL for non-iOS", () => {
    expect(buildDirectionsUrl(13.05, 80.24, "Phoenix Mall", "other")).toBe(
      "https://www.google.com/maps/dir/?api=1&destination=13.05,80.24",
    );
    expect(buildDirectionsUrl(-33.86, -151.2, null, "other")).toBe(
      "https://www.google.com/maps/dir/?api=1&destination=-33.86,-151.2",
    );
  });

  it("uses Apple Maps on iOS and encodes the label", () => {
    expect(buildDirectionsUrl(13.05, 80.24, "Phoenix Mall & Spa", "ios")).toBe(
      "maps://?q=Phoenix%20Mall%20%26%20Spa&ll=13.05,80.24",
    );
    expect(buildDirectionsUrl(13.05, 80.24, null, "ios")).toBe("maps://?q=13.05,80.24");
    expect(buildDirectionsUrl(13.05, 80.24, "   ", "ios")).toBe("maps://?q=13.05,80.24");
  });

  it("detects iOS from the user agent only when asked", () => {
    expect(detectDirectionsPlatform("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0)")).toBe("ios");
    expect(detectDirectionsPlatform("Mozilla/5.0 (iPad; CPU OS 18_0)")).toBe("ios");
    expect(detectDirectionsPlatform("Mozilla/5.0 (Windows NT 10.0)")).toBe("other");
    expect(detectDirectionsPlatform("")).toBe("other");
  });
});

/* -------------------------------------------------------------------- sorting */

const rankable = (over: Partial<Rankable>): Rankable => ({
  available: true,
  distance: 1,
  price: 50,
  rating: 0,
  ...over,
});

describe("sort for map", () => {
  it("puts booked spaces last in every mode", () => {
    for (const mode of ["best", "price", "distance"] as const) {
      const sorted = sortForMap(
        [
          rankable({ available: false, distance: 0.1, price: 1, rating: 5 }),
          rankable({ available: true, distance: 9, price: 99, rating: 0 }),
        ],
        mode,
      );
      expect(sorted[0].available).toBe(true);
    }
  });

  it("best match ranks by rating and falls back to distance", () => {
    const sorted = sortForMap(
      [
        rankable({ rating: 4.2, distance: 0.4 }),
        rankable({ rating: 4.8, distance: 3 }),
        rankable({ rating: 4.8, distance: 1 }),
        rankable({ rating: 0, distance: 0.1 }),
      ],
      "best",
    );
    expect(sorted.map((s) => `${s.rating}@${s.distance}`)).toEqual([
      "4.8@1",
      "4.8@3",
      "4.2@0.4",
      "0@0.1",
    ]);
  });

  it("cheapest ranks by price then distance, ignoring rating", () => {
    const sorted = sortForMap(
      [
        rankable({ price: 90, distance: 0.2, rating: 5 }),
        rankable({ price: 40, distance: 5, rating: 0 }),
        rankable({ price: 40, distance: 1, rating: 1 }),
      ],
      "price",
    );
    expect(sorted.map((s) => `${s.price}@${s.distance}`)).toEqual(["40@1", "40@5", "90@0.2"]);
  });

  it("closest ranks by distance then price", () => {
    const sorted = sortForMap(
      [
        rankable({ distance: 2, price: 10 }),
        rankable({ distance: 0.5, price: 80 }),
        rankable({ distance: 0.5, price: 20 }),
      ],
      "distance",
    );
    expect(sorted.map((s) => `${s.distance}@${s.price}`)).toEqual(["0.5@20", "0.5@80", "2@10"]);
  });

  it("keeps unknown distances last instead of treating them as zero", () => {
    const sorted = sortForMap(
      [rankable({ distance: null }), rankable({ distance: 4 }), rankable({ distance: 1 })],
      "distance",
    );
    expect(sorted.map((s) => s.distance)).toEqual([1, 4, null]);
  });

  it("keeps unknown prices last", () => {
    const sorted = sortForMap([rankable({ price: null }), rankable({ price: 30 })], "price");
    expect(sorted.map((s) => s.price)).toEqual([30, null]);
  });

  it("is stable for full ties", () => {
    const items = [
      rankable({ rating: 4, distance: 1, price: 10 }),
      rankable({ rating: 4, distance: 1, price: 10 }),
      rankable({ rating: 4, distance: 1, price: 10 }),
    ];
    expect(sortForMap(items, "best")).toEqual(items);
  });

  it("does not mutate its input", () => {
    const input = [rankable({ distance: 2 }), rankable({ distance: 1 })];
    const copy = [...input];
    sortForMap(input, "distance");
    expect(input).toEqual(copy);
  });
});

/* -------------------------------------------------------------------- filters */

const filterSlots = [
  {
    id: "a",
    vehicle_type: "car",
    slot_type: "standard_car",
    hourly_rate: 30,
    daily_rate: 300,
    monthly_rate: 3000,
    covered: true,
    cctv: true,
    disabled_access: false,
  },
  {
    id: "b",
    vehicle_type: "bike",
    slot_type: "bike_bay",
    hourly_rate: 10,
    daily_rate: 100,
    monthly_rate: 900,
    covered: false,
    cctv: true,
    disabled_access: false,
  },
  {
    id: "c",
    vehicle_type: "both",
    slot_type: null,
    hourly_rate: 50,
    daily_rate: 500,
    monthly_rate: 5000,
    covered: true,
    cctv: false,
    disabled_access: true,
  },
];

const filters = (over: Partial<MapFilters> = {}): MapFilters => ({
  vehicle: "all",
  rate: "hourly",
  amenities: [],
  slotTypes: [],
  maxPrice: 100,
  ...over,
});

const listed = (slot: (typeof filterSlots)[number], rate: "hourly" | "daily" | "monthly") =>
  Number(slot[`${rate}_rate`]) || null;

describe("map filters", () => {
  const priceOf = (s: (typeof filterSlots)[number]) => listed(s, "hourly");

  it("treats 'both' as matching car and bike, like before", () => {
    expect(
      filterSlots
        .filter((s) => matchesFilters(s, filters({ vehicle: "car" }), priceOf))
        .map((s) => s.id),
    ).toEqual(["a", "c"]);
    expect(
      filterSlots
        .filter((s) => matchesFilters(s, filters({ vehicle: "bike" }), priceOf))
        .map((s) => s.id),
    ).toEqual(["b", "c"]);
  });

  it("defaults a null space type to standard", () => {
    expect(DEFAULT_SLOT_TYPE).toBe("standard_car");
    const standard = filterSlots.filter((s) =>
      matchesFilters(s, filters({ slotTypes: ["standard_car"] }), priceOf),
    );
    expect(standard.map((s) => s.id)).toEqual(["a", "c"]);
  });

  it("requires every selected amenity", () => {
    expect(
      filterSlots
        .filter((s) => matchesFilters(s, filters({ amenities: ["cctv"] }), priceOf))
        .map((s) => s.id),
    ).toEqual(["a", "b"]);
    expect(
      filterSlots
        .filter((s) => matchesFilters(s, filters({ amenities: ["cctv", "covered"] }), priceOf))
        .map((s) => s.id),
    ).toEqual(["a"]);
  });

  it("applies the price bound to the price it is given (the pin price)", () => {
    const windowPrice = () => 500; // a 24h window total, not the hourly rate
    expect(
      filterSlots.filter((s) => matchesFilters(s, filters({ maxPrice: 60 }), windowPrice)),
    ).toEqual([]);
    expect(
      filterSlots.filter((s) => matchesFilters(s, filters({ maxPrice: 600 }), windowPrice)),
    ).toHaveLength(3);
  });

  it("never hides a slot whose price is unknown", () => {
    const unknown = () => null;
    expect(
      filterSlots.filter((s) => matchesFilters(s, filters({ maxPrice: 1 }), unknown)),
    ).toHaveLength(3);
  });
});

describe("window length validity", () => {
  const hourly = { min: 0.5, max: 24, step: 0.5 };
  const daily = { min: 1, max: 30, step: 1 };

  it("accepts every valid step, including the ones that used to fail", () => {
    // Regression: Number.isInteger(value / step + 1e-9) is false for exact values.
    expect(isValidDuration(2, hourly)).toBe(true);
    expect(isValidDuration(0.5, hourly)).toBe(true);
    expect(isValidDuration(24, hourly)).toBe(true);
    expect(isValidDuration(2.5, hourly)).toBe(true);
    expect(isValidDuration(1, daily)).toBe(true);
    expect(isValidDuration(30, daily)).toBe(true);
  });

  it("rejects off-step and out-of-range values", () => {
    expect(isValidDuration(0.3, hourly)).toBe(false);
    expect(isValidDuration(2.2, hourly)).toBe(false);
    expect(isValidDuration(0, hourly)).toBe(false);
    expect(isValidDuration(24.5, hourly)).toBe(false);
    expect(isValidDuration(1.5, daily)).toBe(false);
    expect(isValidDuration(Number.NaN, hourly)).toBe(false);
  });
});

describe("filter facet counts", () => {
  const priceOf = (s: (typeof filterSlots)[number]) => listed(s, "hourly");
  const options = {
    amenityKeys: ["covered", "cctv", "disabled_access"],
    slotTypeKeys: ["standard_car", "bike_bay"],
    rateKeys: ["hourly", "daily", "monthly"] as const,
  };

  it("counts what would match with each option, ignoring its own dimension", () => {
    const counts = facetCounts(filterSlots, filters(), priceOf, options);
    expect(counts.amenities).toEqual({ covered: 2, cctv: 2, disabled_access: 1 });
    expect(counts.slotTypes).toEqual({ standard_car: 2, bike_bay: 1 });
    expect(counts.vehicles).toEqual({ all: 3, car: 2, bike: 2, both: 1 });
    expect(counts.rates).toEqual({ hourly: 3, daily: 3, monthly: 3 });
  });

  it("follows the other active filters", () => {
    const counts = facetCounts(filterSlots, filters({ vehicle: "car" }), priceOf, options);
    expect(counts.amenities).toEqual({ covered: 2, cctv: 1, disabled_access: 1 });
    expect(counts.vehicles).toEqual({ all: 3, car: 2, bike: 2, both: 1 });
  });

  it("shrinks with the price bound", () => {
    const counts = facetCounts(filterSlots, filters({ maxPrice: 30 }), priceOf, options);
    expect(counts.amenities).toEqual({ covered: 1, cctv: 2, disabled_access: 0 });
    expect(counts.slotTypes).toEqual({ standard_car: 1, bike_bay: 1 });
  });

  it("counts nothing when a price bound excludes everything", () => {
    const counts = facetCounts(filterSlots, filters({ maxPrice: 1 }), priceOf, options);
    expect(Object.values(counts.amenities)).toEqual([0, 0, 0]);
  });
});

/* ------------------------------------------------------------ owner demand */

describe("demand medians", () => {
  it("takes the middle value and rounds it", () => {
    expect(medianHourly([30, 10, 20])).toBe(20);
    expect(medianHourly([10, 20, 30, 41])).toBe(25);
    expect(medianHourly([12.4, 12.6])).toBe(13);
  });

  it("returns null for no comparable spaces", () => {
    expect(medianHourly([])).toBeNull();
    expect(medianHourly([Number.NaN])).toBeNull();
  });

  it("suppresses results below five comparable spaces", () => {
    expect(MIN_COMPARABLES).toBe(5);
    expect(COMPARABLE_RADIUS_KM).toBe(1);
  });
});

describe("listing quality", () => {
  const complete = {
    photos: ["https://example.test/1.jpg"],
    accessInstructions: "Gate code 1234",
    heightLimitCm: 210,
    reviews: 4,
    availabilityUpdatedAt: new Date().toISOString(),
  };

  it("gives a complete listing 100 with no gaps", () => {
    expect(listingQuality(complete)).toEqual({ score: 100, gaps: [] });
  });

  it("lists each specific gap with its field", () => {
    const result = listingQuality({
      photos: [],
      accessInstructions: "  ",
      heightLimitCm: null,
      reviews: 0,
      availabilityUpdatedAt: null,
    });
    expect(result.score).toBe(0);
    expect(result.gaps.map((g) => g.field)).toEqual([
      "photos",
      "reviews",
      "access_instructions",
      "height_limit_cm",
      "slot_availability",
    ]);
    expect(result.gaps.map((g) => g.label)).toContain("No height limit");
    expect(result.gaps.map((g) => g.label)).toContain("No access instructions");
  });

  it("flags availability older than 30 days and nothing newer", () => {
    const now = new Date("2026-06-01T12:00:00Z");
    const old = new Date(now.getTime() - 31 * 24 * 3600e3).toISOString();
    const recent = new Date(now.getTime() - 29 * 24 * 3600e3).toISOString();
    expect(
      listingQuality({ ...complete, availabilityUpdatedAt: old, now }).gaps.map((g) => g.key),
    ).toEqual(["availability"]);
    expect(
      listingQuality({ ...complete, availabilityUpdatedAt: recent, now }).gaps.map((g) => g.key),
    ).toEqual([]);
  });

  it("adds up to a 0-100 score", () => {
    const result = listingQuality({ ...complete, photos: [], heightLimitCm: null });
    expect(result.score).toBe(100 - 30 - 15);
  });
});

/* ------------------------------------------------------------- drift guard */

describe("server cap mirror", () => {
  it("matches SEARCH_RESULT_CAP in search.server.ts", () => {
    const source = readFileSync(new URL("../src/lib/search.server.ts", import.meta.url), "utf8");
    const match = source.match(/SEARCH_RESULT_CAP\s*=\s*(\d+)/);
    expect(Number(match?.[1])).toBe(SEARCH_RESULT_CAP);
  });
});

describe("arrive validation", () => {
  const NOW = Date.parse("2030-01-15T10:00:00.000Z");
  const at = (ms: number) => new Date(ms).toISOString();

  it("rejects an empty or unparseable value", () => {
    expect(validateArriveValue("", NOW)).toEqual({
      ok: false,
      message: "Choose a valid arrival time.",
    });
    expect(validateArriveValue("not-a-date", NOW).ok).toBe(false);
  });

  it("allows four minutes in the past and rejects six", () => {
    expect(validateArriveValue(at(NOW - 4 * 60_000), NOW).ok).toBe(true);
    expect(validateArriveValue(at(NOW - 6 * 60_000), NOW)).toEqual({
      ok: false,
      message: "Arrival time can't be more than 5 minutes in the past.",
    });
  });

  it("allows exactly 90 days ahead and rejects one minute beyond", () => {
    const ninetyDays = 90 * 24 * 60 * 60_000;
    expect(validateArriveValue(at(NOW + ninetyDays), NOW).ok).toBe(true);
    expect(validateArriveValue(at(NOW + ninetyDays + 60_000), NOW)).toEqual({
      ok: false,
      message: "Arrival time can't be more than 90 days ahead.",
    });
  });
});

describe("default window for a destination pick", () => {
  const NOW = Date.parse("2030-01-15T10:00:00.000Z");

  it("starts in 15 minutes, runs 2 hours, hourly, at the anchor", () => {
    expect(defaultWindowQuery({ lat: 13.05, lng: 80.24 }, NOW)).toEqual({
      startTime: new Date(NOW + 15 * 60_000).toISOString(),
      duration: 2,
      rateType: "hourly",
      lat: 13.05,
      lng: 80.24,
    });
  });
});

describe("window verdict", () => {
  it("has no verdict without an active window", () => {
    expect(windowVerdict(null, false)).toBeNull();
    expect(windowVerdict({ available: true }, false)).toBeNull();
  });

  it("separates available, unavailable and outside", () => {
    expect(windowVerdict({ available: true }, true)).toBe("available");
    expect(windowVerdict({ available: false }, true)).toBe("unavailable");
    expect(windowVerdict(null, true)).toBe("outside");
    expect(windowVerdict(undefined, true)).toBe("outside");
  });
});

describe("outside results ordering", () => {
  it("sorts outside last, after available and unavailable, in every mode", () => {
    const rows: Rankable[] = [
      { available: false, outside: true, distance: 0.1, price: 10, rating: 5 },
      { available: false, distance: 0.2, price: 20, rating: 4 },
      { available: true, distance: 9, price: 30, rating: 3 },
    ];
    for (const mode of ["best", "price", "distance"] as const) {
      const ids = sortForMap(
        rows.map((row, index) => ({ ...row, id: String(index) })),
        mode,
      ).map((row) => row.id);
      expect(ids).toEqual(["2", "1", "0"]);
    }
  });
});

describe("nearest available points for the one-shot fit", () => {
  const anchor = { lat: 13.05, lng: 80.24 };

  it("drops unavailable candidates and caps at eight", () => {
    const candidates = Array.from({ length: 12 }, (_, index) => ({
      id: `s${index}`,
      lat: 13.05 + index * 0.01,
      lng: 80.24,
      available: index !== 0,
    }));
    const picked = nearestAvailablePoints(anchor, candidates, 8);
    expect(picked).toHaveLength(8);
    expect(picked.map((point) => point.id)).toEqual([
      "s1",
      "s2",
      "s3",
      "s4",
      "s5",
      "s6",
      "s7",
      "s8",
    ]);
  });

  it("sorts by distance and keeps input order for equal distances", () => {
    const picked = nearestAvailablePoints(
      anchor,
      [
        { id: "far", lat: 13.5, lng: 80.24, available: true },
        { id: "tie-a", lat: 13.15, lng: 80.24, available: true },
        { id: "tie-b", lat: 13.15, lng: 80.24, available: true },
      ],
      8,
    );
    expect(picked.map((point) => point.id)).toEqual(["tie-a", "tie-b", "far"]);
  });
});
