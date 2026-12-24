import { describe, expect, it } from "vitest";
import { placeMapControls, type MapControlsPlacement } from "../src/components/SlotMap";

// Geometry (all in map-pane pixels): 44px buttons, 8px gap, 148px vertical stack, 16px
// bottom anchor, 8px gap below the header card, 4px minimum gap above BottomTabs.
const STACK = 148;
const BUTTON = 44;

type Case = {
  name: string;
  input: { mapHeight: number; cardBottom: number; tabsTop: number };
  expected: MapControlsPlacement | null;
};

const cases: Case[] = [
  {
    name: "390×844, no destination: vertical stack keeps its bottom-right position",
    input: { mapHeight: 764, cardBottom: 320, tabsTop: 785 },
    expected: { top: 600, horizontal: false },
  },
  {
    name: "390×844, destination card: vertical stack clears the taller card",
    input: { mapHeight: 764, cardBottom: 442, tabsTop: 785 },
    expected: { top: 600, horizontal: false },
  },
  {
    name: "360×800, destination card: vertical stack keeps its bottom-right position",
    input: { mapHeight: 720, cardBottom: 442, tabsTop: 741 },
    expected: { top: 556, horizontal: false },
  },
  {
    name: "390×844, filter panel open (card 650): row below the card",
    input: { mapHeight: 764, cardBottom: 650, tabsTop: 785 },
    expected: { top: 704, horizontal: true },
  },
  {
    name: "real 390 phone with browser chrome (map 573, card 442, tabs 599): horizontal row, all three visible",
    input: { mapHeight: 573, cardBottom: 442, tabsTop: 599 },
    expected: { top: 513, horizontal: true },
  },
  {
    name: "real 390 phone where the vertical stack just fits at card+8: vertical at the card edge",
    input: { mapHeight: 573, cardBottom: 442, tabsTop: 603 },
    expected: { top: 450, horizontal: false },
  },
  {
    name: "real 360 phone with browser chrome (map 537, card 442, tabs 563): horizontal row, all three visible",
    input: { mapHeight: 537, cardBottom: 442, tabsTop: 563 },
    expected: { top: 477, horizontal: true },
  },
  {
    name: "row clamped above BottomTabs when the bottom anchor would cross them",
    input: { mapHeight: 560, cardBottom: 400, tabsTop: 520 },
    expected: { top: 472, horizontal: true },
  },
  {
    name: "row raised by a tall card while staying above BottomTabs",
    input: { mapHeight: 560, cardBottom: 460, tabsTop: 560 },
    expected: { top: 500, horizontal: true },
  },
  {
    name: "vertical fit exactly at the 4px tabs gap boundary",
    input: { mapHeight: 600, cardBottom: 430, tabsTop: 590 },
    expected: { top: 438, horizontal: false },
  },
  {
    name: "one pixel less tabs room switches to the horizontal row",
    input: { mapHeight: 600, cardBottom: 430, tabsTop: 589 },
    expected: { top: 540, horizontal: true },
  },
  {
    name: "card bottom 0 (no floating card): vertical bottom-right",
    input: { mapHeight: 500, cardBottom: 0, tabsTop: 520 },
    expected: { top: 336, horizontal: false },
  },
  {
    name: "tall filter card within the map: horizontal row fits between card and tabs",
    input: { mapHeight: 764, cardBottom: 650, tabsTop: 785 },
    expected: { top: 704, horizontal: true },
  },
  {
    name: "very tall card near the map bottom: row clamps above tabs (may sit under the card, best effort)",
    input: { mapHeight: 764, cardBottom: 760, tabsTop: 785 },
    expected: { top: 737, horizontal: true },
  },
  {
    name: "infeasible both ways: row clamps above tabs and cannot clear the card (short/landscape best effort)",
    input: { mapHeight: 400, cardBottom: 390, tabsTop: 400 },
    expected: { top: 352, horizontal: true },
  },
];

describe("placeMapControls", () => {
  it.each(cases)("$name", ({ input, expected }) => {
    expect(placeMapControls(input)).toEqual(expected);
  });

  it("returns null for zero/negative/non-finite geometry (CSS bottom-4 fallback)", () => {
    expect(placeMapControls({ mapHeight: 0, cardBottom: 300, tabsTop: 400 })).toBeNull();
    expect(placeMapControls({ mapHeight: -10, cardBottom: 300, tabsTop: 400 })).toBeNull();
    expect(placeMapControls({ mapHeight: 700, cardBottom: Number.NaN, tabsTop: 800 })).toBeNull();
    expect(placeMapControls({ mapHeight: 700, cardBottom: 300, tabsTop: Number.NaN })).toBeNull();
    expect(
      placeMapControls({ mapHeight: 700, cardBottom: Number.POSITIVE_INFINITY, tabsTop: 800 }),
    ).toBeNull();
  });

  it("keeps the vertical stack fully between card and BottomTabs whenever it chooses vertical", () => {
    const verticalCases = cases.filter(
      (c) => c.expected && !c.expected.horizontal && c.input.mapHeight > 0,
    );
    expect(verticalCases.length).toBeGreaterThan(0);
    for (const { input, expected } of verticalCases) {
      const placed = placeMapControls(input);
      expect(placed).not.toBeNull();
      expect(placed!.horizontal).toBe(false);
      expect(placed!.top).toBe(expected!.top);
      // stack top >= card bottom + 8
      expect(placed!.top).toBeGreaterThanOrEqual(input.cardBottom + 8);
      // stack bottom (top + 148) <= BottomTabs top - 4
      expect(placed!.top + STACK).toBeLessThanOrEqual(input.tabsTop - 4);
      // bottom-anchored stays as low as possible unless the card forces it higher
      expect(placed!.top).toBe(Math.max(input.mapHeight - 16 - STACK, input.cardBottom + 8));
    }
  });

  it("keeps the horizontal row fully between card and BottomTabs whenever the band allows it", () => {
    const horizontalCases = cases.filter((c) => c.expected?.horizontal && c.input.mapHeight > 0);
    expect(horizontalCases.length).toBeGreaterThan(0);
    for (const { input, expected } of horizontalCases) {
      const placed = placeMapControls(input);
      expect(placed!.horizontal).toBe(true);
      expect(placed!.top).toBe(expected!.top);
      // The row always stays above BottomTabs (4px gap).
      expect(placed!.top + BUTTON).toBeLessThanOrEqual(input.tabsTop - 4);
      // When the band is feasible (card bottom + 8 <= row top), it clears the card too.
      const feasible = input.cardBottom + 8 <= input.tabsTop - 4 - BUTTON;
      if (feasible) {
        expect(placed!.top).toBeGreaterThanOrEqual(input.cardBottom + 8);
      }
    }
  });

  it("only picks horizontal when the vertical stack cannot fit (or when it cannot fit beside the card)", () => {
    // For every horizontal choice with enough vertical room, the vertical stack must be
    // either taller than the available band or impossible below the card.
    for (const { input, expected } of cases) {
      if (!expected?.horizontal) continue;
      const verticalTop = Math.max(input.mapHeight - 16 - STACK, input.cardBottom + 8);
      const verticalFits =
        verticalTop >= input.cardBottom + 8 && verticalTop + STACK <= input.tabsTop - 4;
      expect(verticalFits).toBe(false);
    }
  });
});
