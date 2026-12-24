import { describe, expect, it } from "vitest";
import { selectedPinPanDelta, sheetPanHeaderBottom } from "../src/components/SlotMap";
import { SELECTED_PIN_HEIGHT } from "../src/lib/google-maps";

/* ------------------------------------------------------ sheetPanHeaderBottom */

describe("sheetPanHeaderBottom", () => {
  const cases: {
    name: string;
    input: { headerCardBottom?: number | null; fitPaddingTop?: number | null };
    expected: number;
  }[] = [
    {
      name: "live compact card bottom wins over the stale full-card fitPadding",
      input: { headerCardBottom: 197, fitPaddingTop: 496 },
      expected: 197,
    },
    {
      name: "falls back to fitPadding.top - 16 when the live rect is null",
      input: { headerCardBottom: null, fitPaddingTop: 496 },
      expected: 480,
    },
    {
      name: "falls back to fitPadding.top - 16 when the live rect is undefined",
      input: { headerCardBottom: undefined, fitPaddingTop: 382 },
      expected: 366,
    },
    {
      name: "a zero live bottom is ignored (fallback)",
      input: { headerCardBottom: 0, fitPaddingTop: 496 },
      expected: 480,
    },
    {
      name: "a negative live bottom is ignored (fallback)",
      input: { headerCardBottom: -5, fitPaddingTop: 496 },
      expected: 480,
    },
    {
      name: "a NaN live bottom is ignored (fallback)",
      input: { headerCardBottom: Number.NaN, fitPaddingTop: 496 },
      expected: 480,
    },
    {
      name: "an infinite live bottom is ignored (fallback)",
      input: { headerCardBottom: Number.POSITIVE_INFINITY, fitPaddingTop: 496 },
      expected: 480,
    },
    {
      name: "static 366 fallback when nothing is measured",
      input: {},
      expected: 366,
    },
    {
      name: "static 366 fallback when fitPadding is non-finite",
      input: { headerCardBottom: null, fitPaddingTop: Number.NaN },
      expected: 366,
    },
    {
      name: "a tiny fitPaddingTop clamps at 0",
      input: { headerCardBottom: null, fitPaddingTop: 10 },
      expected: 0,
    },
    {
      name: "a zero fitPaddingTop clamps at 0",
      input: { headerCardBottom: null, fitPaddingTop: 0 },
      expected: 0,
    },
    {
      name: "a negative fitPaddingTop clamps at 0",
      input: { headerCardBottom: null, fitPaddingTop: -30 },
      expected: 0,
    },
    {
      name: "no-destination compact card bottom is used when live",
      input: { headerCardBottom: 141, fitPaddingTop: 496 },
      expected: 141,
    },
  ];
  it.each(cases)("$name", ({ input, expected }) => {
    expect(sheetPanHeaderBottom(input)).toBe(expected);
  });

  it("follows the precedence live headerCardBottom → fitPaddingTop − 16 → 366", () => {
    expect(sheetPanHeaderBottom({ headerCardBottom: 197, fitPaddingTop: 496 })).toBe(197);
    expect(sheetPanHeaderBottom({ headerCardBottom: null, fitPaddingTop: 496 })).toBe(480);
    expect(sheetPanHeaderBottom({ headerCardBottom: null, fitPaddingTop: null })).toBe(366);
    expect(sheetPanHeaderBottom({})).toBe(366);
  });
});

/* ------------------------------------------- compact-card sheet pan band */

describe("A3 pan band with the compact header card", () => {
  const CARD_WITH_DEST = 197; // title + destination row + padding, top-[5rem] → ~197px
  const CARD_NO_DEST = 141;
  const FULL_FIT_PADDING_TOP = 496; // stale full-card value paused while the sheet is open

  const pan = ({
    pinY,
    mapHeight,
    cardBottom,
    sheetHeight,
  }: {
    pinY: number;
    mapHeight: number;
    cardBottom: number;
    sheetHeight: number;
  }) =>
    selectedPinPanDelta({
      pinY,
      mapHeight,
      sheetTop: mapHeight - sheetHeight,
      headerBottom: sheetPanHeaderBottom({
        headerCardBottom: cardBottom,
        fitPaddingTop: FULL_FIT_PADDING_TOP,
      }),
      pinHeight: SELECTED_PIN_HEIGHT,
    });

  it("uses the 58px selected bubble", () => {
    expect(SELECTED_PIN_HEIGHT).toBe(58);
  });

  it("390×844 emulated (root 764, compact card 197, sheet 250): wide comfortable band", () => {
    // sheetTop 514; band [197+8+58, 514-8] = [263, 506]; midpoint 384.5
    const cfg = { mapHeight: 764, cardBottom: CARD_WITH_DEST, sheetHeight: 250 };
    expect(pan({ ...cfg, pinY: 263 })).toBe(0);
    expect(pan({ ...cfg, pinY: 400 })).toBe(0);
    expect(pan({ ...cfg, pinY: 506 })).toBe(0);

    const behind = pan({ ...cfg, pinY: 620 });
    expect(behind).toBeCloseTo(235.5, 5);
    const anchor = 620 - behind;
    expect(anchor).toBeCloseTo(384.5, 5);
    // Bubble stays below the compact card and the anchor stays above the sheet.
    expect(anchor - SELECTED_PIN_HEIGHT).toBeGreaterThan(CARD_WITH_DEST);
    expect(anchor).toBeLessThan(764 - 250);

    const nearTop = pan({ ...cfg, pinY: 240 });
    expect(nearTop).toBeCloseTo(-144.5, 5);
    expect(240 - nearTop).toBeCloseTo(384.5, 5);
    expect(240 - nearTop - SELECTED_PIN_HEIGHT).toBeGreaterThan(CARD_WITH_DEST);
  });

  it("real 390 (root 510, compact card 197, sheet 250): tight band is infeasible, anchor lands above the sheet", () => {
    // sheetTop 260; band would be [263, 252] → infeasible; target = sheetTop − 8 = 252 (≥ card+8 = 205)
    const cfg = { mapHeight: 510, cardBottom: CARD_WITH_DEST, sheetHeight: 250 };
    expect(pan({ ...cfg, pinY: 240 })).toBe(0);
    expect(pan({ ...cfg, pinY: 252 })).toBe(0);

    const delta = pan({ ...cfg, pinY: 400 });
    expect(delta).toBe(148);
    const anchor = 400 - delta;
    expect(anchor).toBe(252);
    // Above the sheet, at least 8px below the compact card.
    expect(anchor).toBeLessThan(260);
    expect(anchor).toBeGreaterThanOrEqual(CARD_WITH_DEST + 8);
    // Best effort on this tight geometry: the bubble top can tuck a few px under the card.
    expect(anchor - SELECTED_PIN_HEIGHT).toBeLessThan(CARD_WITH_DEST);
    expect(anchor - SELECTED_PIN_HEIGHT).toBeGreaterThan(CARD_WITH_DEST - 8);
  });

  it("real 390 with a shorter 220px sheet: band becomes feasible between compact card and sheet", () => {
    // sheetTop 290; band [263, 282]; midpoint 272.5
    const cfg = { mapHeight: 510, cardBottom: CARD_WITH_DEST, sheetHeight: 220 };
    expect(pan({ ...cfg, pinY: 270 })).toBe(0);

    const behind = pan({ ...cfg, pinY: 400 });
    expect(behind).toBeCloseTo(127.5, 5);
    const anchor = 400 - behind;
    expect(anchor).toBeCloseTo(272.5, 5);
    expect(anchor - SELECTED_PIN_HEIGHT).toBeGreaterThan(CARD_WITH_DEST);
    expect(anchor).toBeLessThan(290);

    const nearTop = pan({ ...cfg, pinY: 250 });
    expect(nearTop).toBeCloseTo(-22.5, 5);
    expect(250 - nearTop).toBeCloseTo(272.5, 5);
  });

  it("no destination (compact card 141): the band is wider", () => {
    // root 510, sheet 250 → sheetTop 260; band [141+8+58=207, 252]; midpoint 229.5
    const cfg = { mapHeight: 510, cardBottom: CARD_NO_DEST, sheetHeight: 250 };
    expect(pan({ ...cfg, pinY: 220 })).toBe(0);
    expect(pan({ ...cfg, pinY: 207 })).toBe(0);
    expect(pan({ ...cfg, pinY: 252 })).toBe(0);

    const behind = pan({ ...cfg, pinY: 400 });
    expect(behind).toBeCloseTo(170.5, 5);
    const anchor = 400 - behind;
    expect(anchor).toBeCloseTo(229.5, 5);
    expect(anchor - SELECTED_PIN_HEIGHT).toBeGreaterThan(CARD_NO_DEST);
    expect(anchor).toBeLessThan(260);

    const nearTop = pan({ ...cfg, pinY: 200 });
    expect(nearTop).toBeCloseTo(-29.5, 5);
    expect(200 - nearTop).toBeCloseTo(229.5, 5);
  });

  it("regression: the stale full-card fitPadding alone would no-op; the live compact rect makes the same pin pan", () => {
    // fitPadding is paused at the full-card value while the sheet is open (top 496 → 480).
    const staleHeaderBottom = sheetPanHeaderBottom({
      headerCardBottom: null,
      fitPaddingTop: FULL_FIT_PADDING_TOP,
    });
    expect(staleHeaderBottom).toBe(480);

    const input = {
      pinY: 400,
      mapHeight: 510,
      sheetTop: 510 - 250,
      pinHeight: SELECTED_PIN_HEIGHT,
    };
    const staleDelta = selectedPinPanDelta({ ...input, headerBottom: staleHeaderBottom });
    // Old band [480+8+58=546, 252] is infeasible and target 252 < 488 → no pan at all.
    expect(staleDelta).toBe(0);

    const liveHeaderBottom = sheetPanHeaderBottom({
      headerCardBottom: CARD_WITH_DEST,
      fitPaddingTop: FULL_FIT_PADDING_TOP,
    });
    expect(liveHeaderBottom).toBe(CARD_WITH_DEST);
    const liveDelta = selectedPinPanDelta({ ...input, headerBottom: liveHeaderBottom });
    expect(liveDelta).toBe(148);
    expect(400 - liveDelta).toBe(252);
  });
});
