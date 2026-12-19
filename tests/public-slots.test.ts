import { describe, expect, it } from "vitest";
import {
  PRIVATE_SLOT_FIELDS,
  PUBLIC_SLOT_COLUMNS,
  PUBLIC_SLOT_FIELDS,
  PUBLIC_SLOT_LOOKUP_COLUMNS,
  PUBLIC_SLOT_RESPONSE_FIELDS,
  PUBLIC_SLOTS_DEFAULT_LIMIT,
  PUBLIC_SLOTS_MAX_LIMIT,
  PUBLIC_SLOTS_RADIUS_KM,
  boundingBoxFor,
  clampPublicSlotsLimit,
  isPublicSlotVisible,
  publicSlotsCacheKey,
  rankPublicSlots,
  toPublicSlot,
  verifiedHostFlag,
  type PublicSlot,
  type PublicSlotRow,
} from "../src/lib/public-slots";

const visibleRow: PublicSlotRow = {
  id: "slot-1",
  name: "Phoenix Mall basement",
  approx_area: "Velachery",
  public_lat: 13.0101,
  public_lng: 80.2202,
  hourly_rate: 40,
  daily_rate: 300,
  monthly_rate: 4000,
  rating: 4.6,
  covered: true,
  cctv: false,
  disabled_access: true,
  slot_type: "car",
  approval_status: "approved",
  archived: false,
  is_available: true,
};

/** The same row, but with every private column also present — a leak would show here. */
const leakyRow: PublicSlotRow = {
  ...visibleRow,
  lat: 13.0109,
  lng: 80.2209,
  approx_lat: 13.02,
  approx_lng: 80.23,
  approx_seed: 42,
  full_address: "12/3 Phoenix Marketcity, Velachery, Chennai 600042",
  access_instructions: "Gate 4, ask for Rajesh",
  owner_id: "owner-secret-uuid",
};

describe("public slot allow-list", () => {
  it("selects no private column", () => {
    const selected = PUBLIC_SLOT_COLUMNS.split(",").map((c) => c.trim());
    for (const column of PRIVATE_SLOT_FIELDS) {
      expect(selected).not.toContain(column);
    }
    // The filter columns are read but never returned; assert that separation explicitly.
    expect(selected).toContain("approval_status");
    for (const field of PUBLIC_SLOT_FIELDS) {
      expect(selected).toContain(field);
    }
    // owner_id and the derived badge are never part of the public select.
    expect(selected).not.toContain("owner_id");
    expect(selected).not.toContain("verifiedHost");
  });

  it("adds owner_id only in the server-only lookup select", () => {
    const lookup = PUBLIC_SLOT_LOOKUP_COLUMNS.split(",").map((c) => c.trim());
    for (const field of PUBLIC_SLOT_FIELDS) expect(lookup).toContain(field);
    for (const filter of ["approval_status", "archived", "is_available"]) {
      expect(lookup).toContain(filter);
    }
    expect(lookup).toContain("owner_id");
    for (const column of PRIVATE_SLOT_FIELDS) {
      if (column === "owner_id") continue;
      expect(lookup).not.toContain(column);
    }
  });

  it("returns exactly the fourteen response fields, even when the row carries more", () => {
    const mapped = toPublicSlot(leakyRow);
    expect(mapped).not.toBeNull();
    expect(Object.keys(mapped!).sort()).toEqual([...PUBLIC_SLOT_RESPONSE_FIELDS].sort());
    expect(PUBLIC_SLOT_RESPONSE_FIELDS).toHaveLength(14);
    expect(PUBLIC_SLOT_FIELDS).toHaveLength(13);
    expect(mapped!.verifiedHost).toBe(false);
  });

  it("publishes verifiedHost only when the server passes a strict true", () => {
    expect(toPublicSlot(leakyRow, true)!.verifiedHost).toBe(true);
    for (const notTrue of [false, null, undefined, "true", 1, {}, []]) {
      expect(toPublicSlot(leakyRow, notTrue)!.verifiedHost).toBe(false);
    }
  });

  it("serialises without any private field name or value", () => {
    const mapped = toPublicSlot(leakyRow, true)!;
    // Compare keys and exact JSON keys, never bare substrings: "public_lat" contains
    // "lat" and "public_lng" contains "lng", so a substring check would false-positive.
    const json = JSON.stringify(mapped);
    for (const field of PRIVATE_SLOT_FIELDS) {
      expect(Object.keys(mapped)).not.toContain(field);
      expect(json).not.toContain(`"${field}":`);
    }
    expect(json).not.toContain("Phoenix Marketcity");
    expect(json).not.toContain("Gate 4");
    expect(json).not.toContain("owner-secret-uuid");
    expect(json).toContain('"verifiedHost":true');
  });

  it("publishes only approved, live and available rows", () => {
    expect(isPublicSlotVisible(visibleRow)).toBe(true);
    expect(isPublicSlotVisible({ ...visibleRow, approval_status: "pending" })).toBe(false);
    expect(isPublicSlotVisible({ ...visibleRow, approval_status: "rejected" })).toBe(false);
    expect(isPublicSlotVisible({ ...visibleRow, approval_status: null })).toBe(false);
    expect(isPublicSlotVisible({ ...visibleRow, archived: true })).toBe(false);
    expect(isPublicSlotVisible({ ...visibleRow, archived: null })).toBe(false);
    expect(isPublicSlotVisible({ ...visibleRow, is_available: false })).toBe(false);
    expect(isPublicSlotVisible({ ...visibleRow, is_available: null })).toBe(false);
  });

  it("drops a row that is not visible instead of returning a partial slot", () => {
    expect(toPublicSlot({ ...visibleRow, approval_status: "pending" })).toBeNull();
    expect(toPublicSlot({ ...visibleRow, archived: true })).toBeNull();
    expect(toPublicSlot({ ...visibleRow, is_available: false })).toBeNull();
  });

  it("drops a row with no approximate point rather than pinning it at zero", () => {
    expect(toPublicSlot({ ...visibleRow, public_lat: null })).toBeNull();
    expect(toPublicSlot({ ...visibleRow, public_lng: null })).toBeNull();
    expect(toPublicSlot({ ...visibleRow, public_lat: Number.NaN })).toBeNull();
  });

  it("drops a row whose slot_type is missing rather than defaulting it", () => {
    expect(toPublicSlot({ ...visibleRow, slot_type: undefined })).toBeNull();
    expect(toPublicSlot({ ...visibleRow, slot_type: "" })).toBeNull();
  });

  it("drops a row with no id", () => {
    expect(toPublicSlot({ ...visibleRow, id: undefined })).toBeNull();
    expect(toPublicSlot({ ...visibleRow, id: "" })).toBeNull();
  });

  it("keeps the approximate point, not the exact one", () => {
    const mapped = toPublicSlot(leakyRow)!;
    expect(mapped.public_lat).toBe(13.0101);
    expect(mapped.public_lng).toBe(80.2202);
  });
});

describe("verifiedHostFlag", () => {
  it("is true only for a strict boolean true", () => {
    expect(verifiedHostFlag(true)).toBe(true);
    for (const value of [false, null, undefined, "true", "1", 1, {}, [], Number.NaN]) {
      expect(verifiedHostFlag(value)).toBe(false);
    }
  });
});

const publicSlot = (id: string, lat: number, lng: number): PublicSlot => ({
  id,
  name: id,
  approx_area: "Area",
  public_lat: lat,
  public_lng: lng,
  hourly_rate: 40,
  daily_rate: 300,
  monthly_rate: 4000,
  rating: 4,
  covered: false,
  cctv: false,
  disabled_access: false,
  slot_type: "standard_car",
  verifiedHost: false,
});

describe("public slot listing helpers", () => {
  it("clamps the limit to the default and the maximum", () => {
    expect(clampPublicSlotsLimit(undefined)).toBe(PUBLIC_SLOTS_DEFAULT_LIMIT);
    expect(clampPublicSlotsLimit(Number.NaN)).toBe(PUBLIC_SLOTS_DEFAULT_LIMIT);
    expect(clampPublicSlotsLimit("50")).toBe(PUBLIC_SLOTS_DEFAULT_LIMIT);
    expect(clampPublicSlotsLimit(0)).toBe(1);
    expect(clampPublicSlotsLimit(-5)).toBe(1);
    expect(clampPublicSlotsLimit(12.9)).toBe(12);
    expect(clampPublicSlotsLimit(1000)).toBe(PUBLIC_SLOTS_MAX_LIMIT);
  });

  it("builds cache keys from rounded coordinates and the limit", () => {
    expect(publicSlotsCacheKey({ lat: 13.0101, lng: 80.2202, limit: 100 })).toBe(
      publicSlotsCacheKey({ lat: 13.0104, lng: 80.2201, limit: 100 }),
    );
    expect(publicSlotsCacheKey({ lat: 13.0101, lng: 80.2202, limit: 100 })).not.toBe(
      publicSlotsCacheKey({ lat: 13.0201, lng: 80.2202, limit: 100 }),
    );
    expect(publicSlotsCacheKey({ lat: 13.01, lng: 80.22, limit: 10 })).not.toBe(
      publicSlotsCacheKey({ lat: 13.01, lng: 80.22, limit: 20 }),
    );
    expect(publicSlotsCacheKey({ limit: 50 })).toBe("all:50");
    expect(publicSlotsCacheKey({ lat: null, lng: null, limit: 50 })).toBe("all:50");
  });

  it("builds a symmetric bounding box that widens longitude with latitude", () => {
    const box = boundingBoxFor(13, 80, PUBLIC_SLOTS_RADIUS_KM);
    expect(box.minLat).toBeLessThan(13);
    expect(box.maxLat).toBeGreaterThan(13);
    expect(box.maxLat - 13).toBeCloseTo(box.minLat * -1 + 13, 12);
    expect(box.maxLng - 80).toBeCloseTo(Math.abs(box.minLng - 80), 12);
    // Longitude delta is larger than latitude delta away from the equator.
    expect(box.maxLng - 80).toBeGreaterThan(box.maxLat - 13);
    // Near the pole cos(lat) is clamped, so the box stays finite.
    const polar = boundingBoxFor(90, 0, PUBLIC_SLOTS_RADIUS_KM);
    expect(Number.isFinite(polar.minLng)).toBe(true);
    expect(Number.isFinite(polar.maxLng)).toBe(true);
    expect(polar.maxLng - polar.minLng).toBeCloseTo(2 * (PUBLIC_SLOTS_RADIUS_KM / (111 * 0.1)), 9);
  });

  it("ranks by distance, honors the radius and caps the result", () => {
    const near = publicSlot("near", 13.001, 80);
    const mid = publicSlot("mid", 13.01, 80);
    const far = publicSlot("far", 13.5, 80);

    expect(
      rankPublicSlots([far, mid, near], { lat: 13, lng: 80, limit: 10 }).map((s) => s.id),
    ).toEqual(["near", "mid"]);
    expect(
      rankPublicSlots([far, mid, near], { lat: 13, lng: 80, limit: 1 }).map((s) => s.id),
    ).toEqual(["near"]);
    expect(
      rankPublicSlots([far, mid, near], { lat: 13, lng: 80, limit: 10, radiusKm: 0.5 }).map(
        (s) => s.id,
      ),
    ).toEqual(["near"]);
  });

  it("breaks equal distances by id and leaves the input untouched", () => {
    const a = publicSlot("b", 13.01, 80);
    const b = publicSlot("a", 13.01, 80);
    const input = [a, b];
    const ranked = rankPublicSlots(input, { lat: 13, lng: 80, limit: 10 });
    expect(ranked.map((s) => s.id)).toEqual(["a", "b"]);
    expect(input.map((s) => s.id)).toEqual(["b", "a"]);
  });
});
