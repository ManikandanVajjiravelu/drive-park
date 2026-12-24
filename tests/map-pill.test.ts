import { describe, expect, it } from "vitest";
import { areaPillEligible, VIEWPORT_TOLERANCE_M, type AreaPillGate } from "../src/lib/map-helpers";

// The search anchor ("Anna Nagar"), where the fit puts the camera (a slightly different
// centre because it frames the anchor + nearest pins), and a user pan from that fit.
const anchor = { lat: 13.05, lng: 80.24 };
const fitted = { lat: 13.06, lng: 80.25 };
const moved = { lat: 13.061, lng: 80.25 }; // ~111 m north of the fitted centre
const near = { lat: 13.0603, lng: 80.25 }; // ~33 m north of the fitted centre
const far = { lat: 13.075, lng: 80.24 }; // ~2.8 km from the anchor

const base: AreaPillGate = {
  windowActive: true,
  fetching: false,
  userMovedSinceFit: true,
  viewport: moved,
  baseline: fitted,
};

describe("areaPillEligible", () => {
  const cases: { name: string; gate: AreaPillGate; expected: boolean }[] = [
    {
      name: "active search + user gesture + >50 m from the post-fit baseline → eligible",
      gate: base,
      expected: true,
    },
    {
      name: "the original bug: fit moved the camera far from the anchor, no user gesture → not eligible",
      gate: { ...base, userMovedSinceFit: false, viewport: fitted, baseline: anchor },
      expected: false,
    },
    {
      name: "fit moved the viewport, userMoved flag still false → not eligible",
      gate: { ...base, userMovedSinceFit: false },
      expected: false,
    },
    {
      name: "late idle at the fitted centre (baseline = fitted centre) → not eligible",
      gate: { ...base, viewport: fitted, baseline: fitted },
      expected: false,
    },
    {
      name: "zoom-only gesture (userMoved true, centre unchanged) → not eligible",
      gate: { ...base, viewport: fitted, baseline: fitted },
      expected: false,
    },
    {
      name: "pan shorter than the 50 m tolerance → not eligible",
      gate: { ...base, viewport: near },
      expected: false,
    },
    {
      name: "~49 m pan is still inside the tolerance → not eligible",
      gate: { ...base, viewport: { lat: fitted.lat + 0.00044, lng: fitted.lng } },
      expected: false,
    },
    {
      name: "~51 m pan crosses the tolerance → eligible",
      gate: { ...base, viewport: { lat: fitted.lat + 0.00046, lng: fitted.lng } },
      expected: true,
    },
    {
      name: "~56 m pan → eligible",
      gate: { ...base, viewport: { lat: fitted.lat + 0.0005, lng: fitted.lng } },
      expected: true,
    },
    {
      name: "search in flight hides the pill → not eligible",
      gate: { ...base, fetching: true },
      expected: false,
    },
    {
      name: "no active window (cleared / never searched) → not eligible",
      gate: { ...base, windowActive: false },
      expected: false,
    },
    {
      name: "failed search (window inactive) hides the pill even after a pan → not eligible",
      gate: { ...base, windowActive: false, fetching: false, viewport: far },
      expected: false,
    },
    {
      name: "missing baseline → not eligible",
      gate: { ...base, baseline: null },
      expected: false,
    },
    {
      name: "missing viewport → not eligible",
      gate: { ...base, viewport: null },
      expected: false,
    },
    {
      name: "missing viewport (undefined) → not eligible",
      gate: { ...base, viewport: undefined },
      expected: false,
    },
    {
      name: "fit withheld because the user panned during the fetch: anchor fallback + gesture → eligible",
      gate: {
        ...base,
        viewport: far,
        baseline: anchor,
        userMovedSinceFit: true,
      },
      expected: true,
    },
    {
      name: "fit withheld during the fetch but no user gesture → not eligible",
      gate: {
        ...base,
        viewport: far,
        baseline: anchor,
        userMovedSinceFit: false,
      },
      expected: false,
    },
    {
      name: "Search this area re-baselines to the current viewport → hidden until the next pan",
      gate: { ...base, viewport: far, baseline: far, userMovedSinceFit: false },
      expected: false,
    },
    {
      name: "after a Search-this-area re-baseline, a new >50 m pan is eligible again",
      gate: {
        ...base,
        viewport: { lat: far.lat + 0.001, lng: far.lng },
        baseline: far,
        userMovedSinceFit: true,
      },
      expected: true,
    },
    {
      name: "panning back to the baseline hides the pill",
      gate: { ...base, viewport: fitted, baseline: fitted, userMovedSinceFit: true },
      expected: false,
    },
  ];
  it.each(cases)("$name", ({ gate, expected }) => {
    expect(areaPillEligible(gate)).toBe(expected);
  });

  it("uses the shared 50 m viewport tolerance", () => {
    expect(VIEWPORT_TOLERANCE_M).toBe(50);
    // Just inside and just outside the tolerance relative to the fitted baseline.
    expect(
      areaPillEligible({
        ...base,
        baseline: fitted,
        viewport: { lat: fitted.lat + 0.00044, lng: fitted.lng },
      }),
    ).toBe(false);
    expect(
      areaPillEligible({
        ...base,
        baseline: fitted,
        viewport: { lat: fitted.lat + 0.00046, lng: fitted.lng },
      }),
    ).toBe(true);
  });

  it("does not mutate its gate input", () => {
    const gate: AreaPillGate = { ...base };
    areaPillEligible(gate);
    expect(gate).toEqual(base);
  });
});
