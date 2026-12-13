import { describe, expect, it } from "vitest";
import {
  PRIVATE_SLOT_FIELDS,
  PUBLIC_SLOT_COLUMNS,
  PUBLIC_SLOT_FIELDS,
  isPublicSlotVisible,
  toPublicSlot,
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
  });

  it("returns exactly the thirteen public fields, even when the row carries more", () => {
    const mapped = toPublicSlot(leakyRow);
    expect(mapped).not.toBeNull();
    expect(Object.keys(mapped!).sort()).toEqual([...PUBLIC_SLOT_FIELDS].sort());
  });

  it("serialises without any private field name or value", () => {
    const mapped = toPublicSlot(leakyRow)!;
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
