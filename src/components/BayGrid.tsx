import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, X } from "lucide-react";
import type { LotLayout } from "@/types/supabase-augment";
import {
  ENTRANCE_COMPASS,
  buildBayCells,
  type BayInput,
  type BayState,
  type EntranceSide,
} from "@/lib/bay-layout";

export interface BayGridProps {
  layout: LotLayout;
  bays: readonly BayInput[];
  selectedSlotId?: string | null;
  /** Called with the tapped bay; the caller decides whether a tap selects or deselects. */
  onSelectSlot?: (slotId: string) => void;
  className?: string;
}

const DIRECTION: Record<EntranceSide, string> = {
  top: "flex-col",
  bottom: "flex-col-reverse",
  left: "flex-row",
  right: "flex-row-reverse",
};

const ENTRANCE_ARROW: Record<EntranceSide, typeof ArrowDown> = {
  top: ArrowDown,
  bottom: ArrowUp,
  left: ArrowRight,
  right: ArrowLeft,
};

const CELL_TONE: Record<BayState, string> = {
  available: "border-success/50 bg-success/10 text-success hover:bg-success/20",
  selected: "border-accent bg-accent text-accent-foreground ring-2 ring-accent/40",
  occupied: "border-border bg-muted text-muted-foreground",
  blocked: "border-transparent bg-foreground/10 text-muted-foreground",
  missing: "border-dashed border-border bg-transparent text-muted-foreground/60",
};

const LEGEND: { state: BayState; label: string; swatch: string }[] = [
  { state: "available", label: "Available", swatch: "border-success/50 bg-success/10" },
  { state: "occupied", label: "Occupied", swatch: "border-border bg-muted" },
  { state: "selected", label: "Selected", swatch: "border-accent bg-accent" },
  { state: "blocked", label: "Blocked", swatch: "border-transparent bg-foreground/10" },
];

/**
 * The cinema-style bay picker. Presentational only: it parses nothing (the caller runs
 * parseLotLayout), fetches nothing, and books nothing. Every unavailable cell is
 * `aria-disabled` with `tabIndex={-1}` rather than `disabled`, so screen readers can
 * still announce the bay and its state.
 */
export function BayGrid({
  layout,
  bays,
  selectedSlotId,
  onSelectSlot,
  className = "",
}: BayGridProps) {
  const cells = buildBayCells(layout, bays, selectedSlotId);
  const Arrow = ENTRANCE_ARROW[layout.entrance_side];
  const compass = ENTRANCE_COMPASS[layout.entrance_side];

  return (
    <section
      aria-label={`Bay map, ${layout.rows} rows by ${layout.cols} columns, entrance ${compass}`}
      className={`space-y-3 ${className}`}
    >
      <div className={`flex gap-3 ${DIRECTION[layout.entrance_side]}`}>
        <div className="flex shrink-0 items-center gap-1.5 self-center text-[11px] font-bold uppercase tracking-[0.12em] text-muted-foreground">
          <Arrow className="h-4 w-4 text-primary" aria-hidden />
          <span>Entrance: {compass}</span>
        </div>

        <div className="min-w-0 flex-1 overflow-x-auto overscroll-x-contain pb-1">
          <div
            role="group"
            aria-label="Bays"
            className="grid min-w-max gap-1.5 [--bay:clamp(2.5rem,6vw,3.75rem)]"
            style={{
              gridTemplateColumns: `repeat(${layout.cols}, var(--bay))`,
              gridTemplateRows: `repeat(${layout.rows}, var(--bay))`,
            }}
          >
            {cells.map((cell) => {
              const bayId = cell.bay?.id ?? null;
              const interactive =
                !!onSelectSlot &&
                !!bayId &&
                (cell.state === "available" || cell.state === "selected");

              return (
                <button
                  key={`${cell.row}:${cell.col}`}
                  type="button"
                  aria-label={cell.accessibleName}
                  aria-pressed={interactive ? cell.state === "selected" : undefined}
                  aria-disabled={!interactive}
                  tabIndex={interactive ? 0 : -1}
                  onClick={interactive && bayId ? () => onSelectSlot?.(bayId) : undefined}
                  style={{ gridColumnStart: cell.col, gridRowStart: cell.row }}
                  className={`flex h-[var(--bay)] w-[var(--bay)] items-center justify-center rounded-lg border text-[10px] font-bold leading-none transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 focus-visible:ring-offset-background ${
                    CELL_TONE[cell.state]
                  } ${interactive ? "cursor-pointer" : "cursor-not-allowed"}`}
                >
                  {cell.state === "blocked" ? (
                    <X className="h-3.5 w-3.5" aria-hidden />
                  ) : cell.state === "missing" ? (
                    <span aria-hidden>·</span>
                  ) : (
                    <span aria-hidden>{cell.label}</span>
                  )}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      <ul className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[11px] font-semibold text-muted-foreground">
        {LEGEND.map((item) => (
          <li key={item.state} className="flex items-center gap-1.5">
            <span className={`h-3 w-3 rounded border ${item.swatch}`} aria-hidden />
            {item.label}
          </li>
        ))}
        <li className="flex items-center gap-1.5">
          <span className="h-3 w-3 rounded border border-dashed border-border" aria-hidden />
          Not mapped
        </li>
      </ul>
    </section>
  );
}
