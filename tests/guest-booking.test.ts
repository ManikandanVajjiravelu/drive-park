import { describe, expect, it } from "vitest";
import { safeNextPath } from "@/lib/safe-next";
import {
  buildGuestDetailPath,
  buildSlotBookingPath,
  defaultGuestLength,
  guestRatePrice,
  parseGuestWindowSearch,
  validateGuestWindow,
  type GuestWindowPrefs,
} from "@/lib/guest-booking";
import { localInput } from "@/lib/map-discovery";

const NOW = new Date(2026, 11, 25, 17, 0, 0).getTime();
const SLOT_ID = "b07915bf-d808-4bec-ac14-1790886ea0b0";
const inFuture = (minutes: number) => localInput(NOW + minutes * 60_000);

describe("guest window validation", () => {
  it("accepts valid hourly, daily and monthly windows and returns an ISO start", () => {
    const arrive = inFuture(30);
    for (const [rate, length] of [
      ["hourly", 2],
      ["daily", 3],
      ["monthly", 2],
    ] as const) {
      const result = validateGuestWindow({ arrive, rate, length }, NOW);
      expect(result.ok).toBe(true);
      if (result.ok) {
        expect(result.rate).toBe(rate);
        expect(result.length).toBe(length);
        expect(result.startTime).toBe(new Date(arrive).toISOString());
      }
    }
  });

  it("rejects wrong steps, zero/negative, over-limit and past/too-far arrival", () => {
    const arrive = inFuture(30);
    for (const input of [
      { arrive, rate: "hourly" as const, length: 0.25 },
      { arrive, rate: "hourly" as const, length: 25 },
      { arrive, rate: "daily" as const, length: 0 },
      { arrive, rate: "daily" as const, length: 1.5 },
      { arrive, rate: "monthly" as const, length: 13 },
      { arrive: localInput(NOW - 10 * 60_000), rate: "hourly" as const, length: 2 },
      { arrive: localInput(NOW + 100 * 24 * 60 * 60_000), rate: "hourly" as const, length: 2 },
      { arrive: "2026-02-31T10:00", rate: "hourly" as const, length: 2 },
      { arrive: "", rate: "hourly" as const, length: 2 },
    ]) {
      expect(validateGuestWindow(input, NOW).ok).toBe(false);
    }
  });

  it("uses sensible defaults per rate type", () => {
    expect(defaultGuestLength("hourly")).toBe(2);
    expect(defaultGuestLength("daily")).toBe(1);
    expect(defaultGuestLength("monthly")).toBe(1);
  });
});

describe("guest detail search sanitation", () => {
  it("round-trips a valid window through the public detail URL", () => {
    const prefs: GuestWindowPrefs = { arrive: inFuture(45), rate: "daily", length: 4 };
    expect(parseGuestWindowSearch(prefs, NOW)).toEqual(prefs);
    const path = buildGuestDetailPath(SLOT_ID, prefs);
    expect(safeNextPath(path)).toBe(path);
    const url = new URL(path, "https://usop.local");
    expect(url.pathname).toBe(`/park/${SLOT_ID}`);
    expect(url.searchParams.get("arrive")).toBe(prefs.arrive);
    expect(url.searchParams.get("length")).toBe("4");
    expect(url.searchParams.get("rate")).toBe("daily");
  });

  it("falls back safely for missing, malformed, past or mismatched values", () => {
    const fallback = parseGuestWindowSearch({}, NOW);
    expect(fallback.rate).toBe("hourly");
    expect(fallback.length).toBe(2);
    expect(new Date(fallback.arrive).getTime()).toBeGreaterThan(NOW);

    const bad = parseGuestWindowSearch(
      {
        arrive: "not-a-date",
        rate: "weekly",
        length: 0.25,
      },
      NOW,
    );
    expect(bad.rate).toBe("hourly");
    expect(bad.length).toBe(2);

    const wrongRateLength = parseGuestWindowSearch(
      { arrive: inFuture(30), rate: "daily", length: 0.5 },
      NOW,
    );
    expect(wrongRateLength.rate).toBe("daily");
    expect(wrongRateLength.length).toBe(1);
  });
});

describe("guest booking handoff preserves space and preferences", () => {
  it("builds a safe relative slot path whose query matches the slot page prefill", () => {
    const startTime = new Date(inFuture(30)).toISOString();
    const path = buildSlotBookingPath(SLOT_ID, { startTime, length: 2, rate: "hourly" });
    expect(path.startsWith(`/slot/${SLOT_ID}?`)).toBe(true);
    expect(safeNextPath(path)).toBe(path);
    const url = new URL(path, "https://usop.local");
    expect(url.pathname).toBe(`/slot/${SLOT_ID}`);
    expect(url.searchParams.get("start")).toBe(startTime);
    expect(url.searchParams.get("length")).toBe("2");
    expect(url.searchParams.get("rate")).toBe("hourly");
    // The authenticated slot route accepts exactly start / length / rate as optional prefill.
    expect([...url.searchParams.keys()].sort()).toEqual(["length", "rate", "start"]);
  });

  it("encodes the space id and preserves monthly/daily booking preferences", () => {
    const startTime = new Date(inFuture(30)).toISOString();
    for (const [rate, length] of [
      ["daily", 3],
      ["monthly", 2],
    ] as const) {
      const url = new URL(
        buildSlotBookingPath(SLOT_ID, { startTime, length, rate }),
        "https://usop.local",
      );
      expect(url.searchParams.get("rate")).toBe(rate);
      expect(url.searchParams.get("length")).toBe(String(length));
    }
    expect(buildSlotBookingPath("x/y", { startTime, length: 2, rate: "hourly" })).toContain(
      "/slot/x%2Fy?",
    );
  });

  it("exposes the public rate for the chosen rate type", () => {
    const slot = { hourly_rate: 50, daily_rate: 400, monthly_rate: 1500 };
    expect(guestRatePrice(slot, "hourly")).toBe(50);
    expect(guestRatePrice(slot, "daily")).toBe(400);
    expect(guestRatePrice(slot, "monthly")).toBe(1500);
  });
});
