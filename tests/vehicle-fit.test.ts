import { describe, expect, it } from "vitest";
import {
  MAX_VEHICLE_CM,
  MIN_VEHICLE_CM,
  fitMessage,
  fitVerdict,
  formatCentimetres,
  isFitWarning,
  parseCentimetres,
} from "../src/lib/vehicle-fit";

describe("fit verdict", () => {
  it("is unknown without both sides of a dimension", () => {
    expect(fitVerdict({ height_cm: 195 }, { height_limit_cm: null })).toEqual({ kind: "unknown" });
    expect(fitVerdict({ height_cm: null }, { height_limit_cm: 180 })).toEqual({ kind: "unknown" });
    expect(fitVerdict({}, {})).toEqual({ kind: "unknown" });
    expect(fitVerdict(null, null)).toEqual({ kind: "unknown" });
  });

  it("fits when the car is inside every limit it can compare", () => {
    expect(
      fitVerdict({ height_cm: 160, width_cm: 170 }, { height_limit_cm: 180, width_limit_cm: 180 }),
    ).toEqual({ kind: "fits" });
  });

  it("treats an exact match as fitting", () => {
    expect(fitVerdict({ height_cm: 180 }, { height_limit_cm: 180 })).toEqual({ kind: "fits" });
  });

  it("reports a too-tall car with both numbers", () => {
    expect(fitVerdict({ height_cm: 195 }, { height_limit_cm: 180 })).toEqual({
      kind: "too_tall",
      limitCm: 180,
      vehicleCm: 195,
    });
  });

  it("reports a too-wide car", () => {
    expect(fitVerdict({ width_cm: 195 }, { width_limit_cm: 180 })).toEqual({
      kind: "too_wide",
      limitCm: 180,
      vehicleCm: 195,
    });
  });

  it("reports height before width when both fail", () => {
    expect(
      fitVerdict({ height_cm: 200, width_cm: 200 }, { height_limit_cm: 180, width_limit_cm: 180 })
        .kind,
    ).toBe("too_tall");
  });

  it("compares the one dimension both sides have", () => {
    // Height unknown on the car, width known on both: still a useful answer.
    expect(fitVerdict({ width_cm: 170 }, { height_limit_cm: 180, width_limit_cm: 165 })).toEqual({
      kind: "too_wide",
      limitCm: 165,
      vehicleCm: 170,
    });
  });

  it("ignores zero and negative dimensions instead of treating them as small cars", () => {
    expect(fitVerdict({ height_cm: 0 }, { height_limit_cm: 180 })).toEqual({ kind: "unknown" });
    expect(fitVerdict({ height_cm: -5 }, { height_limit_cm: 180 })).toEqual({ kind: "unknown" });
    expect(fitVerdict({ height_cm: 200 }, { height_limit_cm: 0 })).toEqual({ kind: "unknown" });
  });
});

describe("fit message", () => {
  it("speaks in metres with two decimals", () => {
    expect(formatCentimetres(195)).toBe("1.95 m");
    expect(formatCentimetres(180)).toBe("1.80 m");
    expect(formatCentimetres(null)).toBeNull();
  });

  it("has copy for warnings only", () => {
    expect(fitMessage({ kind: "too_tall", limitCm: 180, vehicleCm: 195 })).toBe(
      "Clearance 1.80 m — your car is 1.95 m.",
    );
    expect(fitMessage({ kind: "too_wide", limitCm: 180, vehicleCm: 195 })).toBe(
      "Space is 1.80 m wide — your car is 1.95 m.",
    );
    expect(fitMessage({ kind: "fits" })).toBeNull();
    expect(fitMessage({ kind: "unknown" })).toBeNull();
  });

  it("flags only real mismatches", () => {
    expect(isFitWarning({ kind: "too_tall", limitCm: 180, vehicleCm: 195 })).toBe(true);
    expect(isFitWarning({ kind: "too_wide", limitCm: 180, vehicleCm: 195 })).toBe(true);
    expect(isFitWarning({ kind: "fits" })).toBe(false);
    expect(isFitWarning({ kind: "unknown" })).toBe(false);
  });
});

describe("form parsing", () => {
  it("treats a blank field as not provided", () => {
    expect(parseCentimetres("")).toBeNull();
    expect(parseCentimetres("   ")).toBeNull();
  });

  it("accepts whole centimetres inside the same range as the database", () => {
    expect(parseCentimetres("195")).toBe(195);
    expect(parseCentimetres(String(MIN_VEHICLE_CM))).toBe(MIN_VEHICLE_CM);
    expect(parseCentimetres(String(MAX_VEHICLE_CM))).toBe(MAX_VEHICLE_CM);
  });

  it("rejects anything else so the form can say why", () => {
    expect(parseCentimetres("19.5")).toBeUndefined();
    expect(parseCentimetres("abc")).toBeUndefined();
    expect(parseCentimetres(String(MIN_VEHICLE_CM - 1))).toBeUndefined();
    expect(parseCentimetres(String(MAX_VEHICLE_CM + 1))).toBeUndefined();
  });
});
