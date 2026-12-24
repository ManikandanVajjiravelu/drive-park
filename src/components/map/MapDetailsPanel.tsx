import { ArrowLeft } from "lucide-react";
import type { Slot } from "@/lib/queries";
import { ParkingDetails, ParkingDetailsActions } from "@/components/map/ParkingDetails";

export type MapDetailsPanelProps = {
  slot: Slot;
  verifiedHost?: boolean | null;
  walk: string | null;
  priceText: string;
  statusText?: string | null;
  rating?: number | null;
  reviewCount?: number | null;
  favorited?: boolean;
  onToggleFavorite?: () => void;
  recentBookingLabel?: string | null;
  outsideFilters?: boolean;
  bookPriceText?: string | null;
  onOpen: () => void;
  onBack: () => void;
};

/**
 * Desktop right-column selected-space panel. It replaces the results list while a pin is
 * selected (the map stays the primary workspace), offers a clear "Back to results" action
 * to restore the accessible list, and keeps Directions / Book now in a fixed footer so the
 * primary action never scrolls out of reach. The body reuses the same details component
 * as the mobile sheet — one data path, one set of honesty rules.
 */
export function MapDetailsPanel({
  slot,
  verifiedHost,
  walk,
  priceText,
  statusText,
  rating,
  reviewCount,
  favorited,
  onToggleFavorite,
  recentBookingLabel,
  outsideFilters,
  bookPriceText,
  onOpen,
  onBack,
}: MapDetailsPanelProps) {
  return (
    <div
      role="region"
      aria-label={`Selected space: ${slot.name}`}
      className="flex h-full min-h-0 flex-col bg-background"
    >
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-border/60 px-5 py-2.5">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex min-h-11 items-center gap-1.5 rounded-full bg-muted px-3 text-xs font-semibold text-foreground transition-colors hover:bg-muted/70"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden />
          Back to results
        </button>
        <span
          aria-hidden
          className="text-[10px] font-semibold uppercase tracking-[0.12em] text-muted-foreground"
        >
          Selected space
        </span>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 py-4">
        <ParkingDetails
          slot={slot}
          verifiedHost={verifiedHost}
          walk={walk}
          priceText={priceText}
          statusText={statusText}
          rating={rating}
          reviewCount={reviewCount}
          favorited={favorited}
          onToggleFavorite={onToggleFavorite}
          recentBookingLabel={recentBookingLabel}
          outsideFilters={outsideFilters}
          expanded
        />
      </div>

      <div className="shrink-0 border-t border-border/60 px-5 py-3">
        <ParkingDetailsActions
          slot={slot}
          walk={walk}
          bookPriceText={bookPriceText}
          onOpen={onOpen}
        />
      </div>
    </div>
  );
}
