import { describe, expect, it } from "vitest";
import {
  bayAccessibleName,
  bayCellState,
  buildBayCells,
  buildBayIndex,
  holdIsActive,
  parseLotLayout,
  type BayInput,
} from "../src/lib/bay-layout";

const bay = (over: Partial<BayInput> & Pick<BayInput, "id">): BayInput => ({
  bay_row: 1,
  bay_col: 1,
  bay_label: "A1",
  status: "open",
  is_available: true,
  ...over,
});

describe("parseLotLayout", () => {
  it("accepts a well-formed layout", () => {
    expect(parseLotLayout({ rows: 3, cols: 4, entrance_side: "left", blocked: [[2, 2]] })).toEqual({
      rows: 3,
      cols: 4,
      entrance_side: "left",
      blocked: [[2, 2]],
    });
  });

  it("omits blocked when nothing is blocked", () => {
    expect(parseLotLayout({ rows: 1, cols: 1, entrance_side: "top" })).toEqual({
      rows: 1,
      cols: 1,
      entrance_side: "top",
    });
  });

  it("rejects junk instead of throwing", () => {
    expect(parseLotLayout(null)).toBeNull();
    expect(parseLotLayout("3x4")).toBeNull();
    expect(parseLotLayout([1, 2])).toBeNull();
    expect(parseLotLayout({ rows: 0, cols: 4, entrance_side: "top" })).toBeNull();
    expect(parseLotLayout({ rows: 3, cols: 4.5, entrance_side: "top" })).toBeNull();
    expect(parseLotLayout({ rows: 3, cols: 4 })).toBeNull();
    expect(parseLotLayout({ rows: 3, cols: 4, entrance_side: "middle" })).toBeNull();
    expect(parseLotLayout({ rows: 41, cols: 4, entrance_side: "top" })).toBeNull();
  });

  it("drops out-of-range, malformed and duplicate blocked cells", () => {
    expect(
      parseLotLayout({
        rows: 3,
        cols: 3,
        entrance_side: "bottom",
        blocked: [[1, 1], [1, 1], [4, 1], [0, 2], [2, 2], [2], ["3", "3"], null],
      }),
    ).toEqual({
      rows: 3,
      cols: 3,
      entrance_side: "bottom",
      blocked: [
        [1, 1],
        [2, 2],
      ],
    });
  });
});

describe("buildBayIndex", () => {
  it("keys bays by their 1-based coordinates", () => {
    const index = buildBayIndex([bay({ id: "a", bay_row: 2, bay_col: 3 })]);
    expect(index.get("2:3")?.id).toBe("a");
    expect(index.get("3:2")).toBeUndefined();
  });

  it("keeps the first bay at a position and skips invalid coordinates", () => {
    const index = buildBayIndex([
      bay({ id: "first", bay_row: 1, bay_col: 1 }),
      bay({ id: "duplicate", bay_row: 1, bay_col: 1 }),
      bay({ id: "zero", bay_row: 0, bay_col: 1 }),
      bay({ id: "fraction", bay_row: 1.5, bay_col: 1 }),
    ]);
    expect(index.size).toBe(1);
    expect(index.get("1:1")?.id).toBe("first");
  });
});

describe("bayCellState", () => {
  const available = bay({ id: "a" });

  it("resolves all five states", () => {
    expect(bayCellState({ bay: available, blocked: false })).toBe("available");
    expect(bayCellState({ bay: available, blocked: false, selectedId: "a" })).toBe("selected");
    expect(bayCellState({ bay: bay({ id: "b", is_available: false }), blocked: false })).toBe(
      "occupied",
    );
    expect(bayCellState({ bay: bay({ id: "c", status: "full" }), blocked: false })).toBe(
      "occupied",
    );
    expect(bayCellState({ bay: null, blocked: false })).toBe("missing");
    expect(bayCellState({ bay: null, blocked: true })).toBe("blocked");
  });

  it("orders the priority: blocked > missing > selected > occupied > available", () => {
    // blocked wins even when a bay is placed there
    expect(bayCellState({ bay: available, blocked: true, selectedId: "a" })).toBe("blocked");
    // missing wins when there is no bay, even if the cell is "selected"
    expect(bayCellState({ bay: null, blocked: false, selectedId: "ghost" })).toBe("missing");
    // selected wins over occupied so the selection can always be undone
    expect(
      bayCellState({ bay: bay({ id: "d", status: "full" }), blocked: false, selectedId: "d" }),
    ).toBe("selected");
    // occupied wins over available
    expect(bayCellState({ bay: bay({ id: "e", is_available: false }), blocked: false })).toBe(
      "occupied",
    );
  });
});

describe("buildBayCells", () => {
  const layout = {
    rows: 2,
    cols: 3,
    entrance_side: "top" as const,
    blocked: [[1, 3] as [number, number]],
  };
  const bays = [
    bay({ id: "a1", bay_row: 1, bay_col: 1, bay_label: "A1" }),
    bay({ id: "a2", bay_row: 1, bay_col: 2, bay_label: null }),
    bay({ id: "b1", bay_row: 2, bay_col: 1, bay_label: "B1", is_available: false }),
    bay({ id: "out", bay_row: 9, bay_col: 9, bay_label: "X9" }),
  ];

  it("emits every cell in row-major order and ignores bays outside the grid", () => {
    const cells = buildBayCells(layout, bays);
    expect(cells).toHaveLength(6);
    expect(cells.map((cell) => `${cell.row}:${cell.col}`)).toEqual([
      "1:1",
      "1:2",
      "1:3",
      "2:1",
      "2:2",
      "2:3",
    ]);
    expect(cells.some((cell) => cell.bay?.id === "out")).toBe(false);
  });

  it("puts the first bay at row 1 column 1 (no off-by-one)", () => {
    const cells = buildBayCells(layout, bays);
    expect(cells[0].bay?.id).toBe("a1");
    expect(cells[0].state).toBe("available");
    expect(cells[0].label).toBe("A1");
  });

  it("uses the blocked tuple's own coordinates", () => {
    const cells = buildBayCells(layout, bays);
    const blockedCell = cells.find((cell) => cell.row === 1 && cell.col === 3);
    expect(blockedCell?.state).toBe("blocked");
    // 1-based: (1,3) must not block (3,1), which is outside this grid anyway, nor (2,2)
    expect(cells.find((cell) => cell.row === 2 && cell.col === 2)?.state).toBe("missing");
  });

  it("falls back to a coordinate name when the host never labelled the bay", () => {
    const cells = buildBayCells(layout, bays);
    const unlabelled = cells.find((cell) => cell.bay?.id === "a2");
    expect(unlabelled?.label).toBe("");
    expect(unlabelled?.accessibleName).toBe("Bay row 1 column 2, available");
  });

  it("marks the selected bay and describes every state accessibly", () => {
    const cells = buildBayCells(layout, bays, { selectedId: "b1" });
    expect(cells.find((cell) => cell.bay?.id === "b1")?.state).toBe("selected");
    expect(bayAccessibleName("blocked", "", 1, 3)).toBe("Blocked cell, row 1 column 3");
    expect(bayAccessibleName("occupied", "B1", 2, 1)).toBe("Bay B1, occupied");
    expect(bayAccessibleName("selected", "B1", 2, 1)).toBe("Bay B1, selected");
    expect(bayAccessibleName("missing", "", 2, 2)).toBe(
      "Cell row 2 column 2, not yet mapped to a space",
    );
  });
});

describe("advisory holds", () => {
  const now = Date.parse("2026-12-08T10:00:00.000Z");
  const future = "2026-12-08T10:05:00.000Z";
  const past = "2026-12-08T09:55:00.000Z";
  const held = (over: Partial<BayInput> = {}) =>
    bay({ id: "h1", held_until: future, held_by: "driver-2", ...over });

  it("knows when a hold is running", () => {
    expect(holdIsActive(future, now)).toBe(true);
    expect(holdIsActive(past, now)).toBe(false);
    expect(holdIsActive(null, now)).toBe(false);
    expect(holdIsActive(undefined, now)).toBe(false);
    expect(holdIsActive("not-a-date", now)).toBe(false);
    // The expiry instant itself is already expired.
    expect(holdIsActive(new Date(now).toISOString(), now)).toBe(false);
  });

  it("shows another driver's active hold as held", () => {
    expect(
      bayCellState({ bay: held(), blocked: false, currentUserId: "driver-1", nowMs: now }),
    ).toBe("held");
  });

  it("treats the driver's own hold as usable", () => {
    expect(
      bayCellState({ bay: held(), blocked: false, currentUserId: "driver-2", nowMs: now }),
    ).toBe("available");
  });

  it("ignores an expired hold", () => {
    expect(
      bayCellState({
        bay: held({ held_until: past }),
        blocked: false,
        currentUserId: "driver-1",
        nowMs: now,
      }),
    ).toBe("available");
  });

  it("keeps held above occupied but below selected", () => {
    expect(
      bayCellState({
        bay: held({ is_available: false }),
        blocked: false,
        currentUserId: "driver-1",
        nowMs: now,
      }),
    ).toBe("held");
    expect(
      bayCellState({
        bay: held(),
        blocked: false,
        selectedId: "h1",
        currentUserId: "driver-1",
        nowMs: now,
      }),
    ).toBe("selected");
    // blocked still wins over a hold
    expect(
      bayCellState({ bay: held(), blocked: true, currentUserId: "driver-1", nowMs: now }),
    ).toBe("blocked");
  });

  it("labels a held bay for screen readers", () => {
    expect(bayAccessibleName("held", "A4", 1, 4)).toBe("Bay A4, on hold by another driver");
  });

  it("explains why an occupied bay is unavailable", () => {
    expect(bayAccessibleName("occupied", "A2", 1, 2, "booked")).toBe(
      "Bay A2, booked for this time",
    );
    expect(bayAccessibleName("occupied", "A3", 1, 3, "closed")).toBe(
      "Bay A3, closed for this time",
    );
    expect(bayAccessibleName("occupied", "A4", 1, 4, "past")).toBe("Bay A4, start time has passed");
    expect(bayAccessibleName("occupied", "A5", 1, 5)).toBe("Bay A5, occupied");
  });

  it("resolves held state through buildBayCells with an injected clock", () => {
    const cells = buildBayCells(
      { rows: 1, cols: 2, entrance_side: "top" },
      [held({ bay_row: 1, bay_col: 1 }), bay({ id: "free", bay_row: 1, bay_col: 2 })],
      { currentUserId: "driver-1", nowMs: now },
    );
    expect(cells[0].state).toBe("held");
    expect(cells[1].state).toBe("available");
  });
});
