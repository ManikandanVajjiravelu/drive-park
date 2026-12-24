import { describe, expect, it } from "vitest";
import type { Reservation, Slot } from "../src/lib/queries";
import {
  formatArriveSummary,
  formatDateSummary,
  formatDurationLabel,
  localInput,
  parseLocalInput,
  placeMapLayersButton,
  recentBookingLabelFor,
  shortWalkLabel,
  vehicleTypeLabel,
} from "../src/lib/map-discovery";

/* ------------------------------------------------------------ date / duration */

describe("localInput / parseLocalInput", () => {
  it("round-trips a local minute value", () => {
    const value = localInput(new Date(2026, 11, 24, 10, 15).getTime());
    expect(value).toBe("2026-12-24T10:15");
    const parsed = parseLocalInput(value);
    expect(parsed?.getFullYear()).toBe(2026);
    expect(parsed?.getMonth()).toBe(11);
    expect(parsed?.getDate()).toBe(24);
    expect(parsed?.getHours()).toBe(10);
    expect(parsed?.getMinutes()).toBe(15);
  });

  it("rejects malformed and impossible values", () => {
    for (const bad of [
      "",
      "today",
      "2026-12-24",
      "2026-12-24T10",
      "2026-12-24T25:00",
      "2026-13-01T10:00",
      "2026-02-31T10:00",
      "2026-12-24T10:60",
      undefined,
      null,
    ]) {
      expect(parseLocalInput(bad as string | null | undefined)).toBeNull();
    }
  });
});

describe("formatDurationLabel", () => {
  it.each([
    [2, "hourly", "2 hrs"],
    [1, "hourly", "1 hr"],
    [0.5, "hourly", "0.5 hrs"],
    [1, "daily", "1 day"],
    [3, "daily", "3 days"],
    [1, "monthly", "1 month"],
    [2, "monthly", "2 months"],
  ] as const)("%s %s → %s", (length, rate, expected) => {
    expect(formatDurationLabel(length, rate)).toBe(expected);
  });

  it("falls back to the rate default for non-positive/non-finite lengths", () => {
    expect(formatDurationLabel(0, "hourly")).toBe("2 hrs");
    expect(formatDurationLabel(Number.NaN, "daily")).toBe("1 day");
    expect(formatDurationLabel(-1, "monthly")).toBe("1 month");
  });
});

describe("formatArriveSummary / formatDateSummary", () => {
  // Fixed local "now": 24 Dec 2026, 09:00.
  const now = new Date(2026, 11, 24, 9, 0);

  it("labels today, tomorrow, yesterday and other dates", () => {
    expect(formatArriveSummary("2026-12-24T10:15", now)).toEqual({
      dayLabel: "Today",
      timeLabel: "10:15 AM",
    });
    expect(formatArriveSummary("2026-12-25T00:05", now)).toEqual({
      dayLabel: "Tomorrow",
      timeLabel: "12:05 AM",
    });
    expect(formatArriveSummary("2026-12-23T23:45", now)).toEqual({
      dayLabel: "Yesterday",
      timeLabel: "11:45 PM",
    });
    expect(formatArriveSummary("2026-12-30T18:30", now)).toEqual({
      dayLabel: "30 Dec",
      timeLabel: "6:30 PM",
    });
    expect(formatArriveSummary("2026-12-24T12:00", now)).toEqual({
      dayLabel: "Today",
      timeLabel: "12:00 PM",
    });
  });

  it("summarises date, time and duration on one line", () => {
    expect(formatDateSummary("2026-12-24T10:15", 2, "hourly", now)).toBe("Today, 10:15 AM · 2 hrs");
    expect(formatDateSummary("2026-12-25T11:00", 1, "daily", now)).toBe(
      "Tomorrow, 11:00 AM · 1 day",
    );
  });

  it("uses a neutral fallback for an invalid or empty arrival", () => {
    expect(formatArriveSummary("", now)).toBeNull();
    expect(formatArriveSummary("not-a-date", now)).toBeNull();
    expect(formatDateSummary("", 2, "hourly", now)).toBe("Choose date & time · 2 hrs");
  });
});

/* -------------------------------------------------------------- recent booking */

describe("recentBookingLabelFor", () => {
  const now = Date.parse("2026-12-24T12:00:00.000Z");
  const base = {
    id: "r1",
    driver_id: "me",
    slot_id: "slot-a",
    start_time: "2026-12-20T10:00:00.000Z",
    end_time: "2026-12-20T12:00:00.000Z",
    status: "completed",
    total_price: 100,
    rate_type: "hourly",
    vehicle_id: null,
    vehicle_plate: null,
    created_at: "2026-12-21T12:00:00.000Z",
  } satisfies Reservation;

  it("returns null without a confirmed same-slot non-cancelled booking", () => {
    expect(recentBookingLabelFor([], "slot-a", now)).toBeNull();
    expect(recentBookingLabelFor(null, "slot-a", now)).toBeNull();
    expect(recentBookingLabelFor([base], null, now)).toBeNull();
    expect(recentBookingLabelFor([base], "slot-b", now)).toBeNull();
    expect(recentBookingLabelFor([{ ...base, status: "cancelled" }], "slot-a", now)).toBeNull();
    expect(recentBookingLabelFor([{ ...base, created_at: undefined }], "slot-a", now)).toBeNull();
    expect(
      recentBookingLabelFor([{ ...base, created_at: "2026-12-25T00:00:00.000Z" }], "slot-a", now),
    ).toBeNull();
  });

  it("labels today, yesterday and N days ago from the booking's created_at", () => {
    expect(
      recentBookingLabelFor([{ ...base, created_at: "2026-12-24T08:00:00.000Z" }], "slot-a", now),
    ).toBe("You booked here today");
    expect(
      recentBookingLabelFor([{ ...base, created_at: "2026-12-23T11:00:00.000Z" }], "slot-a", now),
    ).toBe("You booked here yesterday");
    expect(
      recentBookingLabelFor([{ ...base, created_at: "2026-12-21T12:00:00.000Z" }], "slot-a", now),
    ).toBe("You booked here 3 days ago");
  });

  it("uses the latest matching booking and ignores other slots/cancelled rows", () => {
    const older = { ...base, id: "old", created_at: "2026-12-10T12:00:00.000Z" };
    const newerCancelled = {
      ...base,
      id: "cancel",
      status: "cancelled" as const,
      created_at: "2026-12-23T12:00:00.000Z",
    };
    const otherSlot = {
      ...base,
      id: "other",
      slot_id: "slot-b",
      created_at: "2026-12-23T12:00:00.000Z",
    };
    const upcoming = {
      ...base,
      id: "future",
      status: "upcoming" as const,
      created_at: "2026-12-22T12:00:00.000Z",
      start_time: "2026-12-30T10:00:00.000Z",
    };
    expect(recentBookingLabelFor([older, newerCancelled, otherSlot, upcoming], "slot-a", now)).toBe(
      "You booked here 2 days ago",
    );
  });
});

/* --------------------------------------------------------------------- labels */

describe("vehicleTypeLabel", () => {
  const vehicles: Slot["vehicle_type"][] = ["car", "bike", "both"];
  it.each(vehicles)("%s", (v) => {
    expect(vehicleTypeLabel(v)).toMatch(/Car|Bike/);
  });
  it("maps each value clearly", () => {
    expect(vehicleTypeLabel("car")).toBe("Car");
    expect(vehicleTypeLabel("bike")).toBe("Bike");
    expect(vehicleTypeLabel("both")).toBe("Car & bike");
  });
});

/* ----------------------------------------------------------- compact walk label */

describe("shortWalkLabel", () => {
  it("condenses the existing walk label without inventing a drive time", () => {
    expect(shortWalkLabel("~400m - about 5 min walk to Periyar Nagar, Chennai")).toBe(
      "~400m · ~5 min walk",
    );
    expect(shortWalkLabel("~800m - about 10 min walk")).toBe("~800m · ~10 min walk");
    expect(shortWalkLabel("~1.5 km to Phoenix Mall")).toBe("~1.5 km");
    expect(shortWalkLabel("~1.5 km")).toBe("~1.5 km");
  });

  it("returns null for empty and passes unrecognised text through trimmed", () => {
    expect(shortWalkLabel(null)).toBeNull();
    expect(shortWalkLabel(undefined)).toBeNull();
    expect(shortWalkLabel("")).toBeNull();
    expect(shortWalkLabel("custom label")).toBe("custom label");
  });
});

/* --------------------------------------------------------------------- layers */

describe("placeMapLayersButton", () => {
  it("bottom-aligns left of the vertical stack with an 8px gap", () => {
    expect(placeMapLayersButton({ top: 600, horizontal: false })).toEqual({
      top: 704,
      right: 64,
    });
    expect(placeMapLayersButton({ top: 346, horizontal: false })).toEqual({
      top: 450,
      right: 64,
    });
  });

  it("sits left of the horizontal row with an 8px gap", () => {
    expect(placeMapLayersButton({ top: 513, horizontal: true })).toEqual({
      top: 513,
      right: 168,
    });
  });

  it("returns null for a missing/invalid controls placement (CSS fallback)", () => {
    expect(placeMapLayersButton(null)).toBeNull();
    expect(placeMapLayersButton({ top: Number.NaN, horizontal: false })).toBeNull();
  });
});
