import { describe, expect, it } from "vitest";
import { formatIstWindow, hostBookingNotice } from "../src/lib/host-notify";

const start = "2026-12-08T03:30:00.000Z"; // 09:00 IST
const end = "2026-12-08T05:30:00.000Z"; // 11:00 IST

describe("IST booking window", () => {
  it("formats in Asia/Kolkata regardless of the runtime timezone", () => {
    expect(formatIstWindow(start, end)).toBe("Tue 08 Dec · 09:00–11:00");
  });

  it("keeps a late-evening booking on the same day in IST", () => {
    // 23:00-23:29 IST is 17:30-17:59 UTC.
    expect(formatIstWindow("2026-12-08T17:30:00.000Z", "2026-12-08T17:59:00.000Z")).toBe(
      "Tue 08 Dec · 23:00–23:29",
    );
  });

  it("rolls to the next IST day when UTC is still the day before", () => {
    // 00:30 IST on the 9th is 19:00 UTC on the 8th.
    expect(formatIstWindow("2026-12-08T19:00:00.000Z", "2026-12-08T20:00:00.000Z")).toBe(
      "Wed 09 Dec · 00:30–01:30",
    );
  });

  it("returns an empty string for unusable input", () => {
    expect(formatIstWindow("not-a-date", end)).toBe("");
    expect(formatIstWindow(start, "")).toBe("");
  });
});

describe("host booking notice", () => {
  const base = {
    slotName: "Anna Nagar Covered Bay",
    area: "Anna Nagar West, Chennai",
    plate: "TN01AB1234",
    startsAtIso: start,
    endsAtIso: end,
    totalRupees: 465,
  };

  it("names the plate, space, window and total", () => {
    const notice = hostBookingNotice(base);
    expect(notice.title).toBe("New booking");
    expect(notice.body).toBe(
      "TN01AB1234 booked Anna Nagar Covered Bay (Anna Nagar West, Chennai) · Tue 08 Dec · 09:00–11:00 · ₹465.00",
    );
    expect(notice.email).toEqual({
      slotName: "Anna Nagar Covered Bay",
      area: "Anna Nagar West, Chennai",
      plate: "TN01AB1234",
      window: "Tue 08 Dec · 09:00–11:00",
      total: "₹465.00",
    });
  });

  it("falls back to a neutral driver label and hides a missing area", () => {
    const notice = hostBookingNotice({ ...base, plate: null, area: null });
    expect(notice.body).toBe(
      "A driver booked Anna Nagar Covered Bay · Tue 08 Dec · 09:00–11:00 · ₹465.00",
    );
    expect(notice.email.area).toBeUndefined();
    expect(notice.email.plate).toBeUndefined();
  });

  it("still reads well without a window", () => {
    const notice = hostBookingNotice({ ...base, startsAtIso: "bad", endsAtIso: "bad" });
    expect(notice.body).toBe(
      "TN01AB1234 booked Anna Nagar Covered Bay (Anna Nagar West, Chennai) · ₹465.00",
    );
  });
});
