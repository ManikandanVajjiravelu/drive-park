import { describe, expect, it } from "vitest";
import {
  clampFitPadding,
  MIN_FIT_BOTTOM,
  MIN_FIT_TOP,
  MIN_VISIBLE_MAP_PX,
} from "../src/components/SlotMap";

const mapSum = (height: number) =>
  Math.max(MIN_FIT_TOP + MIN_FIT_BOTTOM, height - MIN_VISIBLE_MAP_PX);

describe("clampFitPadding", () => {
  it("uses the mobile floors 80/96 and the 140px minimum visible map", () => {
    expect(MIN_FIT_TOP).toBe(80);
    expect(MIN_FIT_BOTTOM).toBe(96);
    expect(MIN_VISIBLE_MAP_PX).toBe(140);
  });

  it("leaves a normal portrait measurement untouched", () => {
    // Phone 390x844: root = 844 - 80 = 764px; header card bottom ≈ 320 + 16 = 336;
    // BottomTabs 57 + 16 = 73 → floor 96.
    expect(clampFitPadding({ top: 336, bottom: 96 }, 764)).toEqual({ top: 336, bottom: 96 });
  });

  it("raises anything below the floors", () => {
    expect(clampFitPadding({ top: 12, bottom: 8 }, 764)).toEqual({ top: 80, bottom: 96 });
  });

  it("uses the floors for non-finite values and keeps values when the map height is unknown", () => {
    expect(clampFitPadding({ top: Number.NaN, bottom: Number.POSITIVE_INFINITY }, 764)).toEqual({
      top: 80,
      bottom: 96,
    });
    // No height (map hidden): floors apply, valid values are otherwise left alone.
    expect(clampFitPadding({ top: 336, bottom: 120 }, 0)).toEqual({ top: 336, bottom: 120 });
    expect(clampFitPadding({ top: 336, bottom: 120 }, Number.NaN)).toEqual({
      top: 336,
      bottom: 120,
    });
  });

  it("keeps the normal 80/96 sum for an unknown map height", () => {
    expect(clampFitPadding({ top: 336, bottom: 96 }, 0)).toEqual({ top: 336, bottom: 96 });
  });

  it("clamps the top padding first when the filter panel makes the card huge", () => {
    // 764px map, 140px minimum visible → max sum 624; 96 bottom leaves 528 for the top.
    expect(clampFitPadding({ top: 800, bottom: 96 }, 764)).toEqual({ top: 528, bottom: 96 });
    expect(clampFitPadding({ top: 800, bottom: 96 }, 764).top + 96).toBe(624);
  });

  it("reduces the top before the bottom when both are oversized", () => {
    // max sum 624; bottom 400 leaves at most 224 for the top (still above 80).
    const clamped = clampFitPadding({ top: 700, bottom: 400 }, 764);
    expect(clamped).toEqual({ top: 224, bottom: 400 });
    expect(clamped.top + clamped.bottom).toBe(mapSum(764));
  });

  it("keeps the bottom floor even when the measured bottom is larger than the space allows", () => {
    // max sum 624; bottom 600 leaves 24 for the top → top floor 80, bottom capped at 544.
    const clamped = clampFitPadding({ top: 200, bottom: 600 }, 764);
    expect(clamped).toEqual({ top: 80, bottom: 544 });
    expect(clamped.top).toBeGreaterThanOrEqual(MIN_FIT_TOP);
    expect(clamped.bottom).toBeGreaterThanOrEqual(MIN_FIT_BOTTOM);
    expect(clamped.top + clamped.bottom).toBeLessThanOrEqual(mapSum(764));
  });

  it("handles landscape-short maps where the floors alone exceed the minimum-visible target", () => {
    // 844x390: root = 390 - 80 = 310px. Floors 80 + 96 = 176 > 310 - 140 = 170, so the
    // floors win and the map keeps 134px between card and tabs.
    const clamped = clampFitPadding({ top: 336, bottom: 96 }, 310);
    expect(clamped).toEqual({ top: 80, bottom: 96 });
    expect(clamped.top + clamped.bottom).toBe(176);
    expect(clamped.top + clamped.bottom).toBeLessThanOrEqual(mapSum(310));
  });

  it("never returns padding below the floors or above the available sum", () => {
    const heights = [0, 120, 310, 480, 600, 764, 900];
    const raws = [
      { top: 0, bottom: 0 },
      { top: 80, bottom: 96 },
      { top: 336, bottom: 96 },
      { top: 800, bottom: 96 },
      { top: 700, bottom: 400 },
      { top: 120, bottom: 300 },
    ];
    for (const height of heights) {
      for (const raw of raws) {
        const padded = clampFitPadding(raw, height);
        expect(padded.top).toBeGreaterThanOrEqual(MIN_FIT_TOP);
        expect(padded.bottom).toBeGreaterThanOrEqual(MIN_FIT_BOTTOM);
        if (height > 0) {
          expect(padded.top + padded.bottom).toBeLessThanOrEqual(mapSum(height));
        }
      }
    }
  });
});
