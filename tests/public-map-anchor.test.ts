import { describe, expect, it } from "vitest";
import {
  publicSlotsQueryKey,
  resolveSlotsAnchor,
  shouldRequestLocation,
} from "../src/lib/public-map-anchor";

const DEST = { lat: 13.08, lng: 80.27 };
const LOC = { lat: 12.97, lng: 77.59 };

describe("resolveSlotsAnchor", () => {
  it("prefers a destination over the browser location", () => {
    expect(resolveSlotsAnchor({ destination: DEST, location: LOC })).toEqual({
      lat: 13.08,
      lng: 80.27,
      source: "destination",
    });
  });

  it("falls back to the browser location when no destination is set", () => {
    expect(resolveSlotsAnchor({ destination: null, location: LOC })).toEqual({
      lat: 12.97,
      lng: 77.59,
      source: "location",
    });
  });

  it("uses the destination alone when there is no location", () => {
    expect(resolveSlotsAnchor({ destination: DEST, location: null })).toEqual({
      lat: 13.08,
      lng: 80.27,
      source: "destination",
    });
  });

  it("returns null when neither point is usable", () => {
    expect(resolveSlotsAnchor({})).toBeNull();
    expect(resolveSlotsAnchor({ destination: null, location: null })).toBeNull();
    expect(
      resolveSlotsAnchor({ destination: { lat: Number.NaN, lng: 80 }, location: null }),
    ).toBeNull();
    expect(resolveSlotsAnchor({ destination: { lat: 91, lng: 80 }, location: null })).toBeNull();
    expect(resolveSlotsAnchor({ destination: null, location: { lat: 13, lng: 181 } })).toBeNull();
  });

  it("ignores an unusable destination and uses the location instead", () => {
    expect(
      resolveSlotsAnchor({ destination: { lat: Number.NaN, lng: 80.27 }, location: LOC }),
    ).toEqual({ lat: 12.97, lng: 77.59, source: "location" });
  });
});

describe("publicSlotsQueryKey", () => {
  it("is the no-coordinate key when there is no anchor", () => {
    expect(publicSlotsQueryKey({ destination: null, location: null, limit: 100 })).toEqual([
      "public-slots",
      "all:100",
    ]);
  });

  it("rounds the anchor coordinates so jitter does not re-query", () => {
    expect(
      publicSlotsQueryKey({
        destination: null,
        location: { lat: 13.0801, lng: 80.2702 },
        limit: 100,
      }),
    ).toEqual(["public-slots", "near:13.08:80.27:100"]);
    expect(
      publicSlotsQueryKey({
        destination: null,
        location: { lat: 13.0804, lng: 80.2701 },
        limit: 100,
      }),
    ).toEqual(["public-slots", "near:13.08:80.27:100"]);
    expect(
      publicSlotsQueryKey({ destination: null, location: { lat: 13.2, lng: 80.27 }, limit: 100 }),
    ).toEqual(["public-slots", "near:13.20:80.27:100"]);
  });

  it("includes the limit in the key", () => {
    expect(
      publicSlotsQueryKey({ destination: null, location: { lat: 13.08, lng: 80.27 }, limit: 50 }),
    ).toEqual(["public-slots", "near:13.08:80.27:50"]);
  });

  it("keys the destination ahead of the browser location", () => {
    expect(publicSlotsQueryKey({ destination: DEST, location: LOC, limit: 100 })).toEqual([
      "public-slots",
      "near:13.08:80.27:100",
    ]);
  });

  it("is stable for identical inputs and defaults the limit", () => {
    const a = publicSlotsQueryKey({
      destination: null,
      location: { lat: 12.9716, lng: 77.5946 },
      limit: 100,
    });
    const b = publicSlotsQueryKey({
      destination: null,
      location: { lat: 12.9716, lng: 77.5946 },
      limit: 100,
    });
    expect(a).toEqual(b);
    expect(publicSlotsQueryKey({ destination: null, location: null })).toEqual([
      "public-slots",
      "all:100",
    ]);
  });
});

describe("shouldRequestLocation", () => {
  it("requests once automatically when there is no destination", () => {
    expect(shouldRequestLocation({ destination: null, attempted: false })).toBe(true);
    expect(shouldRequestLocation({ destination: null, attempted: true })).toBe(false);
  });

  it("never prompts while a destination is set", () => {
    expect(shouldRequestLocation({ destination: DEST, attempted: false })).toBe(false);
    expect(shouldRequestLocation({ destination: DEST, attempted: false, userAsked: true })).toBe(
      false,
    );
    expect(shouldRequestLocation({ destination: DEST, attempted: true, userAsked: true })).toBe(
      false,
    );
  });

  it("lets an explicit tap retry after the automatic attempt", () => {
    expect(shouldRequestLocation({ destination: null, attempted: true, userAsked: true })).toBe(
      true,
    );
    expect(shouldRequestLocation({ destination: null, attempted: false, userAsked: true })).toBe(
      true,
    );
  });

  it("treats an unusable destination as no destination", () => {
    expect(
      shouldRequestLocation({
        destination: { lat: Number.NaN, lng: 80 },
        attempted: false,
      }),
    ).toBe(true);
  });
});
