import { ArrowDownWideNarrow, Clock, Shield, Zap, type LucideIcon } from "lucide-react";
import type { QuickChip } from "@/lib/map-helpers";

/**
 * Quick-filter chips. Every chip maps onto the existing filter/sort state (no separate
 * chip state): Open Now and ★ 4.5+ are extra filter fields, Covered/EV are the panel's own
 * amenity/space-type toggles, and Lowest Price only flips the existing sort mode.
 * "Instant Book" is deliberately absent — there is no instant-book flow, and the Entry
 * pass needs a booking/pass context the map does not load.
 */
const QUICK_CHIPS: {
  id: QuickChip;
  label: string;
  icon?: LucideIcon;
  /** Active styling; inactive chips share the muted pill treatment. */
  activeClass: string;
}[] = [
  {
    id: "openNow",
    label: "Open Now",
    icon: Clock,
    activeClass: "bg-success text-success-foreground",
  },
  {
    id: "lowestPrice",
    label: "Lowest Price",
    icon: ArrowDownWideNarrow,
    activeClass: "bg-primary text-primary-foreground",
  },
  {
    id: "covered",
    label: "Covered",
    icon: Shield,
    activeClass: "bg-primary text-primary-foreground",
  },
  {
    id: "ev",
    label: "EV Charging",
    icon: Zap,
    activeClass: "bg-primary text-primary-foreground",
  },
  {
    id: "rating45",
    label: "★ 4.5+",
    activeClass: "bg-primary text-primary-foreground",
  },
];

/**
 * The single horizontally scrollable chips row, always visible directly below the search
 * bar (mobile, tablet and desktop all share this one DOM instance). The scrollbar is
 * hidden but the row stays swipe-scrollable and keyboard-focusable.
 */
export function MapFilterChips({
  pressed,
  onToggle,
  windowActive,
}: {
  pressed: Record<QuickChip, boolean>;
  onToggle: (chip: QuickChip) => void;
  windowActive: boolean;
}) {
  return (
    <div
      role="group"
      aria-label="Quick filters"
      className="-mx-1 flex gap-1.5 overflow-x-auto px-1 pb-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
    >
      {QUICK_CHIPS.map((chip) => {
        const active = pressed[chip.id];
        const Icon = chip.icon;
        return (
          <button
            key={chip.id}
            type="button"
            onClick={() => onToggle(chip.id)}
            aria-pressed={active}
            title={
              chip.id === "openNow"
                ? windowActive
                  ? "Available for your chosen time"
                  : "Open according to the host"
                : undefined
            }
            className={`inline-flex min-h-11 shrink-0 items-center gap-1 whitespace-nowrap rounded-full px-3.5 text-xs font-semibold transition-colors ${
              active
                ? chip.activeClass
                : "bg-card/95 text-muted-foreground ring-1 ring-border/60 backdrop-blur hover:bg-muted hover:text-foreground"
            }`}
          >
            {Icon && <Icon className="w-3.5 h-3.5" aria-hidden />}
            {chip.label}
          </button>
        );
      })}
    </div>
  );
}
