import { describe, expect, it } from "vitest";
import {
  HOLD_WARNING_MS,
  formatHoldClock,
  holdAriaText,
  holdRemainingMs,
  isHoldExpired,
  isHoldExpiringSoon,
  parseHoldExpiry,
} from "../src/lib/hold";

describe("parseHoldExpiry", () => {
  it("returns null when the booking has no hold", () => {
    expect(parseHoldExpiry(null)).toBeNull();
    expect(parseHoldExpiry(undefined)).toBeNull();
    expect(parseHoldExpiry("")).toBeNull();
    expect(parseHoldExpiry("not-a-date")).toBeNull();
  });

  it("parses the server timestamp exactly", () => {
    const iso = "2026-01-01T00:15:00.000Z";
    expect(parseHoldExpiry(iso)).toBe(Date.parse(iso));
  });
});

describe("holdRemainingMs", () => {
  it("counts down from the absolute expiry", () => {
    const expiry = 1_000_000;
    expect(holdRemainingMs(expiry, expiry - 900_000)).toBe(900_000);
  });

  it("never goes negative at or after expiry", () => {
    const expiry = 1_000_000;
    expect(holdRemainingMs(expiry, expiry)).toBe(0);
    expect(holdRemainingMs(expiry, expiry + 60_000)).toBe(0);
  });

  it("is zero without a hold", () => {
    expect(holdRemainingMs(null, Date.now())).toBe(0);
  });

  it("stays correct after a background tab skipped thousands of ticks", () => {
    // No internal counter exists, so a late tick is indistinguishable from an on-time one.
    const expiry = 1_800_000;
    expect(holdRemainingMs(expiry, 0)).toBe(1_800_000);
    expect(holdRemainingMs(expiry, 1_799_000)).toBe(1_000);
  });
});

describe("formatHoldClock", () => {
  it("formats mm:ss and rounds partial seconds up", () => {
    expect(formatHoldClock(0)).toBe("00:00");
    expect(formatHoldClock(1)).toBe("00:01");
    expect(formatHoldClock(999)).toBe("00:01");
    expect(formatHoldClock(900_000)).toBe("15:00");
    expect(formatHoldClock(59_900)).toBe("01:00");
  });

  it("adds hours if a hold somehow runs long", () => {
    expect(formatHoldClock(3_600_000)).toBe("1:00:00");
    expect(formatHoldClock(3_599_000)).toBe("59:59");
  });

  it("clamps negative input", () => {
    expect(formatHoldClock(-5)).toBe("00:00");
  });
});

describe("warning window", () => {
  it("starts at two minutes and excludes expiry itself", () => {
    expect(HOLD_WARNING_MS).toBe(120_000);
    expect(isHoldExpiringSoon(120_001)).toBe(false);
    expect(isHoldExpiringSoon(120_000)).toBe(true);
    expect(isHoldExpiringSoon(1)).toBe(true);
    expect(isHoldExpiringSoon(0)).toBe(false);
  });

  it("expires at zero and after", () => {
    expect(isHoldExpired(1)).toBe(false);
    expect(isHoldExpired(0)).toBe(true);
  });
});

describe("holdAriaText", () => {
  it("speaks minutes, seconds and expiry", () => {
    expect(holdAriaText(0)).toBe("Hold expired.");
    expect(holdAriaText(45_000)).toBe("Hold expires in 45 seconds.");
    expect(holdAriaText(60_000)).toBe("Hold expires in 1 minute.");
    expect(holdAriaText(125_000)).toBe("Hold expires in 2 minutes and 5 seconds.");
  });
});
