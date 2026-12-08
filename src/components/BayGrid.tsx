import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, Clock, Loader2, X } from "lucide-react";
import { HoldCountdown } from "@/components/HoldCountdown";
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
  /** Needed to tell the driver's own hold from another driver's. */
  currentUserId?: string | null;
  /** Bay currently being claimed; renders a spinner and blocks further taps. */
  pendingSlotId?: string | null;
  /** The driver's live five-minute hold, if any. */
  hold?: { slotId: string; expiresAt: string } | null;
  /** Called with the tapped bay; the caller decides whether to hold and navigate. */
  onSelectSlot?: (slotId: string) => void;
  /** Fired once when the countdown reaches zero so the caller can refetch holds. */
  onHoldExpired?: () => void;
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
  available:
    "bg-white border-2 border-emerald-500 text-emerald-700 font-medium shadow-sm [@media(hover:hover)]:hover:bg-emerald-50 dark:border-emerald-400 dark:text-emerald-300 dark:bg-emerald-950/40 dark:[@media(hover:hover)]:hover:bg-emerald-900/40",
  selected: "bg-[#FFD400] border-2 border-[#FFD400] text-black font-bold shadow-md z-10",
  held: "bg-amber-100 border-2 border-amber-400 text-amber-800 font-medium opacity-80 cursor-not-allowed dark:bg-amber-900/40 dark:text-amber-200 dark:border-amber-500",
  occupied:
    "bg-slate-200 border-2 border-slate-200 text-slate-400 cursor-not-allowed dark:bg-slate-700 dark:border-slate-600 dark:text-slate-300",
  blocked:
    "bg-slate-700 border-2 border-slate-700 text-white cursor-not-allowed dark:bg-slate-600 dark:border-slate-500",
  missing: "border-2 border-dashed border-slate-300 bg-transparent text-slate-400",
};

const LEGEND: { state: BayState; label: string; swatch: string }[] = [
  { state: "available", label: "Available", swatch: "bg-white border-2 border-emerald-500" },
  { state: "occupied", label: "Occupied", swatch: "bg-slate-200 border-2 border-slate-200" },
  { state: "held", label: "On hold", swatch: "bg-amber-100 border-2 border-amber-400" },
  { state: "selected", label: "Selected", swatch: "bg-[#FFD400] border-2 border-[#FFD400]" },
  { state: "blocked", label: "Blocked", swatch: "bg-slate-700 border-2 border-slate-700" },
  {
    state: "missing",
    label: "Not mapped",
    swatch: "border-2 border-dashed border-slate-300 bg-transparent",
  },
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
  currentUserId,
  pendingSlotId,
  hold,
  onSelectSlot,
  onHoldExpired,
  className = "",
}: BayGridProps) {
  const cells = buildBayCells(layout, bays, { selectedId: selectedSlotId, currentUserId });
  const Arrow = ENTRANCE_ARROW[layout.entrance_side];
  const compass = ENTRANCE_COMPASS[layout.entrance_side];
  const holdLabel = hold ? (cells.find((cell) => cell.bay?.id === hold.slotId)?.label ?? "") : "";
  const busy = !!pendingSlotId;

  return (
    <section
      aria-label={`Bay map, ${layout.rows} rows by ${layout.cols} columns, entrance ${compass}`}
      className={`space-y-3 ${className}`}
    >
      {hold && (
        <HoldCountdown
          expiresAt={hold.expiresAt}
          onExpire={onHoldExpired}
          caption="5 min bay hold"
          note={
            holdLabel
              ? `Bay ${holdLabel} is held for you while you finish booking.`
              : "A bay is held for you while you finish booking."
          }
          expiredNote="Your hold has ended. Tap a bay to hold it again."
          className="mt-0"
        />
      )}

      <div className={`flex gap-3 ${DIRECTION[layout.entrance_side]}`}>
        <div className="flex shrink-0 items-center gap-1.5 self-center text-[11px] font-bold uppercase tracking-[0.12em] text-muted-foreground">
          <Arrow className="h-4 w-4 text-primary" aria-hidden />
          <span>Entrance: {compass}</span>
        </div>

        <div className="min-w-0 flex-1 overflow-x-auto overscroll-x-contain pb-1">
          <div
            role="group"
            aria-label="Bays"
            aria-busy={busy}
            className="grid min-w-max gap-1.5 [--bay:clamp(2.5rem,6vw,3.75rem)]"
            style={{
              gridTemplateColumns: `repeat(${layout.cols}, var(--bay))`,
              gridTemplateRows: `repeat(${layout.rows}, var(--bay))`,
            }}
          >
            {cells.map((cell) => {
              const bayId = cell.bay?.id ?? null;
              const pending = !!bayId && bayId === pendingSlotId;
              const interactive =
                !!onSelectSlot &&
                !!bayId &&
                !busy &&
                (cell.state === "available" || cell.state === "selected");

              return (
                <button
                  key={`${cell.row}:${cell.col}`}
                  type="button"
                  aria-label={pending ? `${cell.accessibleName}, holding` : cell.accessibleName}
                  aria-pressed={interactive ? cell.state === "selected" : undefined}
                  aria-disabled={!interactive}
                  tabIndex={interactive ? 0 : -1}
                  onClick={interactive && bayId ? () => onSelectSlot?.(bayId) : undefined}
                  style={{ gridColumnStart: cell.col, gridRowStart: cell.row }}
                  className={`relative flex h-[var(--bay)] w-[var(--bay)] items-center justify-center overflow-hidden rounded-lg text-[10px] leading-none transition-all duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 focus-visible:ring-offset-background ${
                    CELL_TONE[cell.state]
                  } ${interactive ? "cursor-pointer" : "cursor-not-allowed"}`}
                >
                  {cell.state === "occupied" && (
                    // Diagonal hatch: occupied bays stay distinguishable without colour.
                    <span
                      aria-hidden
                      className="pointer-events-none absolute inset-0 rounded-lg [background-image:repeating-linear-gradient(135deg,transparent_0_4px,rgba(100,116,139,0.3)_4px_5px)]"
                    />
                  )}
                  <span className="relative">
                    {pending ? (
                      <Loader2
                        className="h-3.5 w-3.5 animate-spin motion-reduce:animate-none"
                        aria-hidden
                      />
                    ) : cell.state === "blocked" ? (
                      <X className="h-3.5 w-3.5" aria-hidden />
                    ) : cell.state === "held" ? (
                      <Clock className="h-3.5 w-3.5" aria-hidden />
                    ) : cell.state === "missing" ? (
                      <span aria-hidden>·</span>
                    ) : (
                      <span aria-hidden>{cell.label}</span>
                    )}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      </div>

      <ul className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[11px] font-semibold text-foreground/80">
        {LEGEND.map((item) => (
          <li key={item.state} className="flex items-center gap-1.5 whitespace-nowrap">
            <span className={`h-3.5 w-3.5 shrink-0 rounded ${item.swatch}`} aria-hidden />
            {item.label}
          </li>
        ))}
      </ul>
    </section>
  );
}
