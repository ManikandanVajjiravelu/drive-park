import { describe, expect, it } from "vitest";
import {
  activeFilterCount,
  chipStates,
  chipsToFilterPatch,
  COVERED_AMENITY,
  EV_SLOT_TYPE,
  facetCounts,
  matchesFilters,
  MIN_RATING_THRESHOLD,
  minRatingFilter,
  openNowPredicate,
  type ActiveFilterInput,
  type ChipFilterPatch,
  type ChipFilterState,
  type FilterableSlot,
  type MapFilters,
  type OpenNowContext,
  type OpenNowSlot,
  type QuickChip,
} from "../src/lib/map-helpers";

type TestSlot = FilterableSlot & {
  id: string;
  slot_type: string | null;
  hourly_rate: number;
  daily_rate: number;
  monthly_rate: number;
  rating: number | null;
  status: string | null;
  is_available: boolean | null;
  covered: boolean;
  cctv: boolean;
};

const slot = (over: Partial<TestSlot> = {}): TestSlot => ({
  id: "slot",
  vehicle_type: "car",
  slot_type: "standard_car",
  hourly_rate: 50,
  daily_rate: 300,
  monthly_rate: 3000,
  rating: 4.7,
  status: "open",
  is_available: true,
  covered: false,
  cctv: false,
  ...over,
});

const filters = (over: Partial<MapFilters> = {}): MapFilters => ({
  vehicle: "all",
  rate: "hourly",
  amenities: [],
  slotTypes: [],
  maxPrice: 10_000,
  ...over,
});

const priceOf = (s: TestSlot) => s.hourly_rate;
const HOST: OpenNowContext = { windowActive: false };

// Fixtures used by the matchesFilters / facetCounts tables.
const evOpen = slot({
  id: "ev-open",
  slot_type: "ev",
  hourly_rate: 50,
  rating: 4.8,
  status: "open",
  is_available: true,
  covered: true,
});
const standardOpen = slot({
  id: "standard-open",
  slot_type: "standard_car",
  hourly_rate: 40,
  rating: 4.2,
  status: "open",
  is_available: true,
  cctv: true,
});
const closedCovered = slot({
  id: "closed-covered",
  slot_type: "ev",
  hourly_rate: 60,
  rating: 4.9,
  status: "full",
  is_available: true,
  covered: true,
});
const hiddenOpen = slot({
  id: "hidden-open",
  slot_type: "standard_car",
  hourly_rate: 30,
  rating: 4.6,
  status: "open",
  is_available: false,
});
const bikeOpen = slot({
  id: "bike-open",
  vehicle_type: "bike",
  slot_type: "two_wheeler",
  hourly_rate: 20,
  rating: 4.6,
  status: "open",
  is_available: true,
});
const allSlots: TestSlot[] = [evOpen, standardOpen, closedCovered, hiddenOpen, bikeOpen];

const facetOptions = {
  amenityKeys: ["covered", "cctv"],
  slotTypeKeys: ["standard_car", "ev", "two_wheeler"],
  rateKeys: ["hourly", "daily", "monthly"] as const,
};

/* ------------------------------------------------------------- minRatingFilter */

describe("minRatingFilter", () => {
  const cases: {
    name: string;
    slot: { rating?: number | null };
    min: number | null | undefined;
    expected: boolean;
  }[] = [
    {
      name: "off (null threshold) passes a 0 rating",
      slot: { rating: 0 },
      min: null,
      expected: true,
    },
    {
      name: "off (undefined threshold) passes a null rating",
      slot: { rating: null },
      min: undefined,
      expected: true,
    },
    { name: "4.5 is inclusive at 4.5", slot: { rating: 4.5 }, min: 4.5, expected: true },
    { name: "4.6 passes 4.5", slot: { rating: 4.6 }, min: 4.5, expected: true },
    { name: "5.0 passes 4.5", slot: { rating: 5 }, min: 4.5, expected: true },
    { name: "boundary just below 4.5 fails", slot: { rating: 4.4999 }, min: 4.5, expected: false },
    { name: "4.4 fails 4.5", slot: { rating: 4.4 }, min: 4.5, expected: false },
    { name: "0 fails 4.5", slot: { rating: 0 }, min: 4.5, expected: false },
    { name: "null rating fails 4.5", slot: { rating: null }, min: 4.5, expected: false },
    { name: "missing rating fails 4.5", slot: {}, min: 4.5, expected: false },
    { name: "NaN rating fails 4.5", slot: { rating: Number.NaN }, min: 4.5, expected: false },
    { name: "threshold 4.0 includes 4.0", slot: { rating: 4.0 }, min: 4, expected: true },
    { name: "threshold 4.0 excludes 3.99", slot: { rating: 3.99 }, min: 4, expected: false },
    { name: "threshold 5.0 includes 5", slot: { rating: 5 }, min: 5, expected: true },
    { name: "threshold 5.0 excludes 4.99", slot: { rating: 4.99 }, min: 5, expected: false },
  ];
  it.each(cases)("$name", ({ slot: s, min, expected }) => {
    expect(minRatingFilter(s, min)).toBe(expected);
  });
});

/* ------------------------------------------------------------ openNowPredicate */

describe("openNowPredicate", () => {
  const cases: {
    name: string;
    hostSlot: OpenNowSlot;
    context: OpenNowContext;
    expected: boolean;
  }[] = [
    {
      name: "no window: host open + is_available true → open",
      hostSlot: { status: "open", is_available: true },
      context: HOST,
      expected: true,
    },
    {
      name: "no window: host open + is_available undefined → open",
      hostSlot: { status: "open" },
      context: { windowActive: false, available: false },
      expected: true,
    },
    {
      name: "no window: host open + is_available false → not open",
      hostSlot: { status: "open", is_available: false },
      context: HOST,
      expected: false,
    },
    {
      name: "no window: host full → not open",
      hostSlot: { status: "full", is_available: true },
      context: HOST,
      expected: false,
    },
    {
      name: "no window: missing host status → not open",
      hostSlot: { is_available: true },
      context: HOST,
      expected: false,
    },
    {
      name: "no window: host closed → not open",
      hostSlot: { status: "closed", is_available: true },
      context: { windowActive: false, available: true },
      expected: false,
    },
    {
      name: "window active: available true wins over host full/is_available false",
      hostSlot: { status: "full", is_available: false },
      context: { windowActive: true, available: true },
      expected: true,
    },
    {
      name: "window active: available true wins over host full",
      hostSlot: { status: "full", is_available: true },
      context: { windowActive: true, available: true },
      expected: true,
    },
    {
      name: "window active: available false excludes a host-open slot",
      hostSlot: { status: "open", is_available: true },
      context: { windowActive: true, available: false },
      expected: false,
    },
    {
      name: "window active: outside results (undefined) is not open",
      hostSlot: { status: "open", is_available: true },
      context: { windowActive: true },
      expected: false,
    },
    {
      name: "window active: outside results (null) is not open",
      hostSlot: { status: "open", is_available: true },
      context: { windowActive: true, available: null },
      expected: false,
    },
  ];
  it.each(cases)("$name", ({ hostSlot, context, expected }) => {
    expect(openNowPredicate(hostSlot, context)).toBe(expected);
  });
});

/* --------------------------------------------------------- matchesFilters chips */

describe("matchesFilters with quick-chip filters", () => {
  it("leaves existing behaviour untouched when openNow/minRating are absent or off", () => {
    expect(matchesFilters(closedCovered, filters(), priceOf)).toBe(true);
    expect(matchesFilters(hiddenOpen, filters(), priceOf)).toBe(true);
    expect(
      matchesFilters(closedCovered, filters({ openNow: false, minRating: null }), priceOf),
    ).toBe(true);
  });

  it("host Open Now uses status='open' && is_available !== false", () => {
    const f = filters({ openNow: true });
    expect(matchesFilters(evOpen, f, priceOf, undefined, HOST)).toBe(true);
    expect(matchesFilters(standardOpen, f, priceOf, undefined, HOST)).toBe(true);
    expect(matchesFilters(closedCovered, f, priceOf, undefined, HOST)).toBe(false);
    expect(matchesFilters(hiddenOpen, f, priceOf, undefined, HOST)).toBe(false);
  });

  it("window Open Now uses only the search availability verdict", () => {
    const f = filters({ openNow: true });
    const available: Record<string, boolean | null | undefined> = {
      "ev-open": false,
      "standard-open": true,
      "closed-covered": true,
      "hidden-open": undefined,
    };
    const windowContext = { windowActive: true, availableOf: (s: TestSlot) => available[s.id] };

    // evOpen is host-open but unavailable for the window → excluded.
    expect(matchesFilters(evOpen, f, priceOf, undefined, windowContext)).toBe(false);
    // closedCovered is host-full but available for the window → included.
    expect(matchesFilters(closedCovered, f, priceOf, undefined, windowContext)).toBe(true);
    // standardOpen is available → included.
    expect(matchesFilters(standardOpen, f, priceOf, undefined, windowContext)).toBe(true);
    // hiddenOpen is outside the results (undefined) → unknown, not open.
    expect(matchesFilters(hiddenOpen, f, priceOf, undefined, windowContext)).toBe(false);
  });

  it("treats a null availability verdict as outside (not open) with a window", () => {
    const f = filters({ openNow: true });
    const unavailable = { windowActive: true, availableOf: () => null };
    expect(matchesFilters(standardOpen, f, priceOf, undefined, unavailable)).toBe(false);
  });

  it("applies the minRating boundary inclusively", () => {
    const atBoundary = slot({ rating: 4.5 });
    const below = slot({ rating: 4.49 });
    const unrated = slot({ rating: null });
    const f = filters({ minRating: 4.5 });
    expect(matchesFilters(atBoundary, f, priceOf)).toBe(true);
    expect(matchesFilters(evOpen, f, priceOf)).toBe(true);
    expect(matchesFilters(below, f, priceOf)).toBe(false);
    expect(matchesFilters(unrated, f, priceOf)).toBe(false);
    expect(matchesFilters(standardOpen, f, priceOf)).toBe(false);
  });

  it("combines chips with the existing panel filters", () => {
    const base = filters({
      openNow: true,
      minRating: 4.5,
      vehicle: "car",
      amenities: ["covered"],
      maxPrice: 55,
    });
    expect(matchesFilters(evOpen, base, priceOf, undefined, HOST)).toBe(true);
    // host closed
    expect(matchesFilters(closedCovered, base, priceOf, undefined, HOST)).toBe(false);
    // below rating
    expect(matchesFilters(standardOpen, base, priceOf, undefined, HOST)).toBe(false);
    // not covered (use a slot that is open, high-rated, cheap, but uncovered)
    const uncoveredHigh = slot({ hourly_rate: 30, rating: 4.9, status: "open" });
    expect(matchesFilters(uncoveredHigh, base, priceOf, undefined, HOST)).toBe(false);
    // over max price
    const expensiveCovered = slot({
      hourly_rate: 90,
      rating: 4.9,
      covered: true,
      status: "open",
    });
    expect(matchesFilters(expensiveCovered, base, priceOf, undefined, HOST)).toBe(false);
    // wrong vehicle
    expect(matchesFilters(bikeOpen, base, priceOf, undefined, HOST)).toBe(false);
  });

  it("does not skip the chip filters when a facet dimension is skipped", () => {
    // Host closed: Open Now still rejects while skipping any panel dimension.
    const hostOpen = filters({ openNow: true });
    for (const skip of ["vehicle", "slotTypes", "amenities"] as const) {
      expect(matchesFilters(closedCovered, hostOpen, priceOf, skip, HOST)).toBe(false);
    }
    // Window available: skipping amenities still applies Open Now + minRating.
    const windowContext = { windowActive: true, availableOf: () => true };
    const both = filters({ openNow: true, minRating: 4.5 });
    expect(matchesFilters(closedCovered, both, priceOf, "amenities", windowContext)).toBe(true);
    expect(matchesFilters(slot({ rating: 4.2 }), both, priceOf, "amenities", windowContext)).toBe(
      false,
    );
  });
});

/* ---------------------------------------------------------------- facetCounts */

describe("facetCounts with quick-chip filters", () => {
  it("keeps the existing counts when no chips are active", () => {
    const counts = facetCounts(allSlots, filters(), priceOf, facetOptions);
    expect(counts.amenities).toEqual({ covered: 2, cctv: 1 });
    expect(counts.slotTypes).toEqual({ standard_car: 2, ev: 2, two_wheeler: 1 });
    expect(counts.vehicles).toEqual({ all: 5, car: 4, bike: 1, both: 0 });
    expect(counts.rates).toEqual({ hourly: 5, daily: 5, monthly: 5 });
  });

  it("counts only host-open slots when Open Now is set without a window", () => {
    const counts = facetCounts(allSlots, filters({ openNow: true }), priceOf, facetOptions, HOST);
    // Passing host-open: evOpen, standardOpen, bikeOpen.
    expect(counts.amenities).toEqual({ covered: 1, cctv: 1 });
    expect(counts.slotTypes).toEqual({ standard_car: 1, ev: 1, two_wheeler: 1 });
    expect(counts.vehicles).toEqual({ all: 3, car: 2, bike: 1, both: 0 });
    expect(counts.rates).toEqual({ hourly: 3, daily: 3, monthly: 3 });
  });

  it("follows the window verdict (and excludes outside slots) when Open Now has a window", () => {
    const available: Record<string, boolean | null | undefined> = {
      "ev-open": false,
      "standard-open": true,
      "closed-covered": true,
      "hidden-open": undefined,
      "bike-open": false,
    };
    const windowContext = { windowActive: true, availableOf: (s: TestSlot) => available[s.id] };
    const counts = facetCounts(
      allSlots,
      filters({ openNow: true }),
      priceOf,
      facetOptions,
      windowContext,
    );
    // Passing: standardOpen (available) + closedCovered (available; host closed ignored).
    expect(counts.amenities).toEqual({ covered: 1, cctv: 1 });
    expect(counts.slotTypes).toEqual({ standard_car: 1, ev: 1, two_wheeler: 0 });
    expect(counts.vehicles).toEqual({ all: 2, car: 2, bike: 0, both: 0 });
    expect(counts.rates).toEqual({ hourly: 2, daily: 2, monthly: 2 });
  });

  it("counts only slots at or above the min rating", () => {
    const counts = facetCounts(allSlots, filters({ minRating: 4.5 }), priceOf, facetOptions);
    // Passing: evOpen 4.8, closedCovered 4.9, hiddenOpen 4.6, bikeOpen 4.6; standardOpen 4.2 out.
    expect(counts.amenities).toEqual({ covered: 2, cctv: 0 });
    expect(counts.slotTypes).toEqual({ standard_car: 1, ev: 2, two_wheeler: 1 });
    expect(counts.vehicles).toEqual({ all: 4, car: 3, bike: 1, both: 0 });
    expect(counts.rates).toEqual({ hourly: 4, daily: 4, monthly: 4 });
  });

  it("applies both chips together in the counts", () => {
    const counts = facetCounts(
      allSlots,
      filters({ openNow: true, minRating: 4.5 }),
      priceOf,
      facetOptions,
      HOST,
    );
    // Host-open and ≥4.5: evOpen (4.8), bikeOpen (4.6); standardOpen is 4.2.
    expect(counts.amenities).toEqual({ covered: 1, cctv: 0 });
    expect(counts.slotTypes).toEqual({ standard_car: 0, ev: 1, two_wheeler: 1 });
    expect(counts.vehicles).toEqual({ all: 2, car: 1, bike: 1, both: 0 });
    expect(counts.rates).toEqual({ hourly: 2, daily: 2, monthly: 2 });
  });
});

/* ----------------------------------------------------------- activeFilterCount */

describe("activeFilterCount", () => {
  const base: ActiveFilterInput = { vehicle: "all", amenities: [], slotTypes: [] };
  const cases: { name: string; input: ActiveFilterInput; expected: number }[] = [
    { name: "empty state → 0", input: base, expected: 0 },
    {
      name: "off chips → 0",
      input: { ...base, openNow: false, minRating: null, maxPriceActive: false },
      expected: 0,
    },
    { name: "vehicle", input: { ...base, vehicle: "car" }, expected: 1 },
    { name: "vehicle both", input: { ...base, vehicle: "both" }, expected: 1 },
    { name: "one amenity", input: { ...base, amenities: ["covered"] }, expected: 1 },
    { name: "two amenities", input: { ...base, amenities: ["covered", "cctv"] }, expected: 2 },
    { name: "one space type", input: { ...base, slotTypes: ["ev"] }, expected: 1 },
    { name: "two space types", input: { ...base, slotTypes: ["ev", "suv"] }, expected: 2 },
    { name: "user-set max price", input: { ...base, maxPriceActive: true }, expected: 1 },
    { name: "open now", input: { ...base, openNow: true }, expected: 1 },
    { name: "min rating", input: { ...base, minRating: 4.5 }, expected: 1 },
    { name: "min rating 0 is still active", input: { ...base, minRating: 0 }, expected: 1 },
    {
      name: "chips + panel items add up (covered + ev + 4.5+ + open now = 4)",
      input: {
        ...base,
        amenities: ["covered"],
        slotTypes: ["ev"],
        openNow: true,
        minRating: 4.5,
      },
      expected: 4,
    },
    {
      name: "panel-shaped state: car + covered + covered? (single entry) + ev + max price",
      input: {
        vehicle: "car",
        amenities: [COVERED_AMENITY],
        slotTypes: [EV_SLOT_TYPE],
        maxPriceActive: true,
      },
      expected: 4,
    },
    {
      name: "everything active",
      input: {
        vehicle: "bike",
        amenities: ["covered", "cctv", "disabled_access"],
        slotTypes: ["ev", "suv"],
        openNow: true,
        minRating: 4.5,
        maxPriceActive: true,
      },
      expected: 1 + 3 + 2 + 1 + 1 + 1,
    },
  ];
  it.each(cases)("$name", ({ input, expected }) => {
    expect(activeFilterCount(input)).toBe(expected);
  });

  it("ignores rate and sort if they are passed as extra fields", () => {
    const input = {
      vehicle: "all",
      amenities: [],
      slotTypes: [],
      rate: "monthly",
      sortMode: "price",
    } as unknown as ActiveFilterInput;
    expect(activeFilterCount(input)).toBe(0);
  });
});

/* ------------------------------------------------- chips ↔ filter/sort state */

const chipState = (over: Partial<ChipFilterState> = {}): ChipFilterState => ({
  openNow: false,
  amenities: [],
  slotTypes: [],
  minRating: null,
  sortMode: "best",
  ...over,
});

/** Apply a chip patch the way map.tsx does, returning a fresh state. */
function applyPatch(state: ChipFilterState, patch: ChipFilterPatch): ChipFilterState {
  return {
    openNow: patch.openNow ?? state.openNow,
    amenities: patch.amenities ? [...patch.amenities] : [...state.amenities],
    slotTypes: patch.slotTypes ? [...patch.slotTypes] : [...state.slotTypes],
    minRating: patch.minRating !== undefined ? patch.minRating : state.minRating,
    sortMode: patch.sortMode ?? state.sortMode,
  };
}

describe("chipStates", () => {
  it("reports every chip off for the default state", () => {
    expect(chipStates(chipState())).toEqual({
      openNow: false,
      lowestPrice: false,
      covered: false,
      ev: false,
      rating45: false,
    });
  });

  it("derives chips from the same state the Filter panel and sort tabs use", () => {
    const states = chipStates(
      chipState({
        openNow: true,
        amenities: ["cctv", COVERED_AMENITY],
        slotTypes: [EV_SLOT_TYPE, "suv"],
        minRating: MIN_RATING_THRESHOLD,
        sortMode: "price",
      }),
    );
    expect(states).toEqual({
      openNow: true,
      lowestPrice: true,
      covered: true,
      ev: true,
      rating45: true,
    });
  });

  it("maps each sort mode onto Lowest Price", () => {
    expect(chipStates(chipState({ sortMode: "best" })).lowestPrice).toBe(false);
    expect(chipStates(chipState({ sortMode: "price" })).lowestPrice).toBe(true);
    expect(chipStates(chipState({ sortMode: "distance" })).lowestPrice).toBe(false);
  });

  it("does not treat panel-only selections as chips", () => {
    const states = chipStates(
      chipState({ amenities: ["cctv"], slotTypes: ["suv"], minRating: null }),
    );
    expect(states.covered).toBe(false);
    expect(states.ev).toBe(false);
    expect(states.rating45).toBe(false);
  });

  it("uses the shared constants", () => {
    expect(COVERED_AMENITY).toBe("covered");
    expect(EV_SLOT_TYPE).toBe("ev");
    expect(MIN_RATING_THRESHOLD).toBe(4.5);
  });
});

describe("chipsToFilterPatch", () => {
  it("Open Now toggles only the openNow field", () => {
    expect(chipsToFilterPatch("openNow", chipState())).toEqual({ openNow: true });
    expect(chipsToFilterPatch("openNow", chipState({ openNow: true }))).toEqual({
      openNow: false,
    });
  });

  it("Lowest Price is a two-way sort toggle that clears Best match / Closest", () => {
    expect(chipsToFilterPatch("lowestPrice", chipState({ sortMode: "best" }))).toEqual({
      sortMode: "price",
    });
    expect(chipsToFilterPatch("lowestPrice", chipState({ sortMode: "distance" }))).toEqual({
      sortMode: "price",
    });
    expect(chipsToFilterPatch("lowestPrice", chipState({ sortMode: "price" }))).toEqual({
      sortMode: "best",
    });
  });

  it("Lowest Price never touches filter fields", () => {
    const state = chipState({
      openNow: true,
      amenities: ["covered"],
      slotTypes: ["ev"],
      minRating: 4.5,
      sortMode: "best",
    });
    const patch = chipsToFilterPatch("lowestPrice", state);
    expect(Object.keys(patch)).toEqual(["sortMode"]);
    expect(patch).toEqual({ sortMode: "price" });
    expect(state).toEqual({
      openNow: true,
      amenities: ["covered"],
      slotTypes: ["ev"],
      minRating: 4.5,
      sortMode: "best",
    });
  });

  it("Covered toggles the exact 'covered' amenity and preserves other amenities", () => {
    expect(chipsToFilterPatch("covered", chipState())).toEqual({ amenities: ["covered"] });
    expect(chipsToFilterPatch("covered", chipState({ amenities: ["cctv"] }))).toEqual({
      amenities: ["cctv", "covered"],
    });
    expect(
      chipsToFilterPatch(
        "covered",
        chipState({ amenities: ["cctv", "covered", "disabled_access"] }),
      ),
    ).toEqual({ amenities: ["cctv", "disabled_access"] });
    const existing = ["cctv"];
    const patch = chipsToFilterPatch("covered", chipState({ amenities: existing }));
    expect(existing).toEqual(["cctv"]);
    expect(patch.amenities).not.toBe(existing);
  });

  it("EV Charging toggles the exact 'ev' space type and preserves other types", () => {
    expect(chipsToFilterPatch("ev", chipState())).toEqual({ slotTypes: ["ev"] });
    expect(chipsToFilterPatch("ev", chipState({ slotTypes: ["suv"] }))).toEqual({
      slotTypes: ["suv", "ev"],
    });
    expect(chipsToFilterPatch("ev", chipState({ slotTypes: ["ev", "suv"] }))).toEqual({
      slotTypes: ["suv"],
    });
  });

  it("★ 4.5+ sets the threshold to 4.5 and clears it when already active", () => {
    expect(chipsToFilterPatch("rating45", chipState())).toEqual({ minRating: 4.5 });
    expect(chipsToFilterPatch("rating45", chipState({ minRating: 4.5 }))).toEqual({
      minRating: null,
    });
    // Any active min rating is toggled off (the chip only ever sets 4.5).
    expect(chipsToFilterPatch("rating45", chipState({ minRating: 4 }))).toEqual({
      minRating: null,
    });
  });

  it("toggling any chip twice returns to the original state", () => {
    const chips: QuickChip[] = ["openNow", "lowestPrice", "covered", "ev", "rating45"];
    const start = chipState({
      openNow: false,
      amenities: ["cctv"],
      slotTypes: ["suv"],
      minRating: null,
      sortMode: "best",
    });
    for (const chip of chips) {
      const once = applyPatch(start, chipsToFilterPatch(chip, start));
      expect(once).not.toEqual(start);
      const twice = applyPatch(once, chipsToFilterPatch(chip, once));
      expect(twice).toEqual(start);
    }
  });

  it("chips and panel share one state: a panel-covered/EV slot reflects as active chips", () => {
    const panelState = chipState({ amenities: ["covered"], slotTypes: ["ev"] });
    expect(chipStates(panelState)).toMatchObject({ covered: true, ev: true });
    const afterCoveredOff = applyPatch(panelState, chipsToFilterPatch("covered", panelState));
    expect(afterCoveredOff.amenities).toEqual([]);
    expect(afterCoveredOff.slotTypes).toEqual(["ev"]);
    expect(chipStates(afterCoveredOff)).toMatchObject({ covered: false, ev: true });
  });

  it("a chip patch leaves every untouched field exactly as it was", () => {
    const state = chipState({
      openNow: true,
      amenities: ["cctv", "covered"],
      slotTypes: ["ev", "suv"],
      minRating: 4.5,
      sortMode: "price",
    });
    const patched = applyPatch(state, chipsToFilterPatch("ev", state));
    expect(patched).toEqual({
      openNow: true,
      amenities: ["cctv", "covered"],
      slotTypes: ["suv"],
      minRating: 4.5,
      sortMode: "price",
    });
  });
});
