import { describe, expect, it } from "vitest";
import {
  SLIDE_CONFIRM_THRESHOLD,
  SLIDE_HANDLE_FALLBACK_PX,
  clamp01,
  shouldConfirm,
  slideProgress,
  slideValueText,
} from "../src/lib/slide-to-confirm";

const track = { left: 100, width: 300 };
const handle = 56; // travel = 300 - 56 = 244
const leftCentre = track.left + handle / 2;
const rightCentre = track.left + track.width - handle / 2;

describe("slideProgress", () => {
  it("is zero when the handle sits at the left edge", () => {
    expect(slideProgress(leftCentre, track, handle)).toBe(0);
  });

  it("is one when the handle centre reaches the right edge", () => {
    expect(slideProgress(rightCentre, track, handle)).toBe(1);
  });

  it("is proportional in between", () => {
    expect(slideProgress(leftCentre + 122, track, handle)).toBeCloseTo(0.5, 5);
  });

  it("clamps a pointer dragged far outside the component", () => {
    expect(slideProgress(-5_000, track, handle)).toBe(0);
    expect(slideProgress(50_000, track, handle)).toBe(1);
  });

  it("survives an unmeasured track or handle", () => {
    expect(slideProgress(500, { left: 0, width: 0 }, handle)).toBe(0);
    expect(slideProgress(500, track, 0)).toBe(1);
    expect(SLIDE_HANDLE_FALLBACK_PX).toBeGreaterThan(0);
  });

  it("ignores a non-finite pointer position", () => {
    expect(slideProgress(Number.NaN, track, handle)).toBe(0);
    expect(slideProgress(Number.POSITIVE_INFINITY, track, handle)).toBe(1);
  });
});

describe("shouldConfirm", () => {
  it("uses the 80% threshold inclusively", () => {
    expect(SLIDE_CONFIRM_THRESHOLD).toBe(0.8);
    expect(shouldConfirm(0.79)).toBe(false);
    expect(shouldConfirm(0.8)).toBe(true);
    expect(shouldConfirm(1)).toBe(true);
    expect(shouldConfirm(0)).toBe(false);
  });

  it("clamps out-of-range values", () => {
    expect(shouldConfirm(-1)).toBe(false);
    expect(shouldConfirm(2)).toBe(true);
  });
});

describe("clamp01", () => {
  it("keeps values inside 0..1", () => {
    expect(clamp01(-0.4)).toBe(0);
    expect(clamp01(0.4)).toBe(0.4);
    expect(clamp01(1.4)).toBe(1);
    expect(clamp01(Number.NaN)).toBe(0);
  });

  it("clamps infinities rather than treating them as unknown", () => {
    expect(clamp01(Number.POSITIVE_INFINITY)).toBe(1);
    expect(clamp01(Number.NEGATIVE_INFINITY)).toBe(0);
  });
});

describe("slideValueText", () => {
  it("reports the percentage for screen readers", () => {
    expect(slideValueText(0, "Slide to end session")).toBe("Slide to end session, 0 percent");
    expect(slideValueText(0.4, "Slide to end session")).toBe("Slide to end session, 40 percent");
    expect(slideValueText(1, "Slide to end session")).toBe("Slide to end session, 100 percent");
  });
});
