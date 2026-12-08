/**
 * Cinema-style bay grid: parsing the lot's jsonb layout and deciding what each cell is.
 *
 * `parking_lots.layout` is jsonb, so it is untrusted input — never cast it. Everything
 * here is pure and tested so the component can stay presentational, and so the 1-based
 * coordinate system (row 1, column 1 is the top-left cell) has exactly one definition.
 */
import type { LotLayout } from "@/types/supabase-augment";
import type { QuoteReason } from "@/lib/quote";
import { holdRemainingMs, isHoldExpired, parseHoldExpiry } from "@/lib/hold";

export type BayState = "blocked" | "missing" | "selected" | "held" | "occupied" | "available";

/** The slice of a slot the grid needs; narrower than the full Slot type on purpose. */
export type BayInput = {
  id: string;
  bay_row: number;
  bay_col: number;
  bay_label: string | null;
  status: "open" | "full";
  is_available: boolean;
  /** Advisory five-minute hold (migration 0023); absent in the Phase-2 preview data. */
  held_until?: string | null;
  held_by?: string | null;
  /** Why the bay is unavailable for the chosen window (from lot_bay_availability). */
  reason?: QuoteReason;
};

export type BayCell = {
  /** 1-based grid coordinates. */
  row: number;
  col: number;
  state: BayState;
  bay: BayInput | null;
  /** What the cell shows: the bay label, or empty when the host never named it. */
  label: string;
  /** Always non-empty; used for aria-labels when `label` is empty. */
  accessibleName: string;
};

export type EntranceSide = "top" | "bottom" | "left" | "right";

export const ENTRANCE_SIDES: readonly EntranceSide[] = ["top", "bottom", "left", "right"];

/** Compass wording for the entrance, used in the visible label and aria text. */
export const ENTRANCE_COMPASS: Record<EntranceSide, string> = {
  top: "north",
  bottom: "south",
  left: "west",
  right: "east",
};

export const LOT_MAX_ROWS = 40;
export const LOT_MAX_COLS = 40;

export function bayKey(row: number, col: number): string {
  return `${row}:${col}`;
}

function positiveInt(value: unknown, max: number): number | null {
  if (typeof value !== "number" || !Number.isInteger(value)) return null;
  if (value < 1 || value > max) return null;
  return value;
}

/**
 * Accepts the raw jsonb value and returns a safe layout, or null when the lot has no
 * usable grid. Blocked cells outside the grid are dropped rather than throwing, because
 * a layout edited by hand can always be slightly wrong.
 */
export function parseLotLayout(raw: unknown): LotLayout | null {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) return null;
  const source = raw as Record<string, unknown>;

  const rows = positiveInt(source.rows, LOT_MAX_ROWS);
  const cols = positiveInt(source.cols, LOT_MAX_COLS);
  if (rows === null || cols === null) return null;

  const side = source.entrance_side;
  const entrance =
    typeof side === "string" && (ENTRANCE_SIDES as readonly string[]).includes(side)
      ? (side as EntranceSide)
      : null;
  if (entrance === null) return null;

  const blocked: [number, number][] = [];
  const seen = new Set<string>();
  if (Array.isArray(source.blocked)) {
    for (const entry of source.blocked) {
      if (!Array.isArray(entry) || entry.length !== 2) continue;
      const row = positiveInt(entry[0], rows);
      const col = positiveInt(entry[1], cols);
      if (row === null || col === null) continue;
      const key = bayKey(row, col);
      if (seen.has(key)) continue;
      seen.add(key);
      blocked.push([row, col]);
    }
  }

  return blocked.length > 0
    ? { rows, cols, entrance_side: entrance, blocked }
    : { rows, cols, entrance_side: entrance };
}

/**
 * Cells keyed by "row:col". Invalid coordinates are skipped and the first bay at a
 * position wins, so duplicate data can never produce two cells or a duplicate React key.
 */
export function buildBayIndex(bays: readonly BayInput[]): Map<string, BayInput> {
  const index = new Map<string, BayInput>();
  for (const bay of bays) {
    if (!Number.isInteger(bay.bay_row) || !Number.isInteger(bay.bay_col)) continue;
    if (bay.bay_row < 1 || bay.bay_col < 1) continue;
    const key = bayKey(bay.bay_row, bay.bay_col);
    if (!index.has(key)) index.set(key, bay);
  }
  return index;
}

/**
 * True while a bay's advisory hold is still running. Reuses the payment-hold clock helpers
 * so expiry semantics (unparseable means "no hold") stay identical across both features.
 */
export function holdIsActive(heldUntil: string | null | undefined, nowMs: number): boolean {
  const expiresAtMs = parseHoldExpiry(heldUntil);
  if (expiresAtMs === null) return false;
  return !isHoldExpired(holdRemainingMs(expiresAtMs, nowMs));
}

/**
 * Priority: blocked, then missing, then selected, then held, then occupied, then available.
 * Selected is deliberately above held — a bay the driver picked must stay clickable so the
 * selection can be undone. Held sits above occupied so the reason a bay cannot be taken is
 * visible ("on hold"), not just "unavailable".
 */
export function bayCellState(args: {
  bay: BayInput | null;
  blocked: boolean;
  selectedId?: string | null;
  currentUserId?: string | null;
  nowMs?: number;
}): BayState {
  if (args.blocked) return "blocked";
  if (!args.bay) return "missing";
  if (args.selectedId && args.bay.id === args.selectedId) return "selected";

  const nowMs = args.nowMs ?? Date.now();
  const heldByOther =
    holdIsActive(args.bay.held_until, nowMs) &&
    (!args.currentUserId || args.bay.held_by !== args.currentUserId);
  if (heldByOther) return "held";

  if (!args.bay.is_available || args.bay.status === "full") return "occupied";
  return "available";
}

export function bayAccessibleName(
  state: BayState,
  label: string,
  row: number,
  col: number,
  reason?: QuoteReason,
): string {
  const name = label || `row ${row} column ${col}`;
  switch (state) {
    case "blocked":
      return `Blocked cell, ${name}`;
    case "missing":
      return `Cell ${name}, not yet mapped to a space`;
    case "held":
      return `Bay ${name}, on hold by another driver`;
    case "occupied":
      if (reason === "booked") return `Bay ${name}, booked for this time`;
      if (reason === "closed") return `Bay ${name}, closed for this time`;
      if (reason === "past") return `Bay ${name}, start time has passed`;
      return `Bay ${name}, occupied`;
    case "selected":
      return `Bay ${name}, selected`;
    case "available":
      return `Bay ${name}, available`;
  }
}

/**
 * Every cell of the grid in row-major order, with its state already resolved. The
 * component only renders what this returns.
 */
export type BayCellOptions = {
  selectedId?: string | null;
  currentUserId?: string | null;
  /** Injectable clock so hold expiry is testable. */
  nowMs?: number;
};

export function buildBayCells(
  layout: LotLayout,
  bays: readonly BayInput[],
  options: BayCellOptions = {},
): BayCell[] {
  const index = buildBayIndex(bays);
  const blocked = new Set((layout.blocked ?? []).map(([row, col]) => bayKey(row, col)));
  const cells: BayCell[] = [];

  for (let row = 1; row <= layout.rows; row += 1) {
    for (let col = 1; col <= layout.cols; col += 1) {
      const bay = index.get(bayKey(row, col)) ?? null;
      const isBlocked = blocked.has(bayKey(row, col));
      const state = bayCellState({
        bay,
        blocked: isBlocked,
        selectedId: options.selectedId,
        currentUserId: options.currentUserId,
        nowMs: options.nowMs,
      });
      const label = bay?.bay_label?.trim() ?? "";
      cells.push({
        row,
        col,
        state,
        bay,
        label,
        accessibleName: bayAccessibleName(state, label, row, col, bay?.reason),
      });
    }
  }

  return cells;
}
