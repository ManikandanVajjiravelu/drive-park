import { ChevronDown, ChevronUp, Navigation, X } from "lucide-react";
import type { Slot } from "@/lib/queries";
import { buildDirectionsUrl } from "@/lib/map-helpers";
import { walkEtaFromWalkLabel } from "@/lib/map-discovery";
import { VerifiedHostBadge } from "@/components/VerifiedHostBadge";
import { ParkingDetails, ParkingDetailsActions } from "@/components/map/ParkingDetails";

export { walkEtaFromWalkLabel };

/**
 * The selected-space sheet that slides up over the map.
 *
 * Two modes share this component:
 * - `legacy` (default; /park): the original compact sheet, unchanged.
 * - `discovery` (/map): the reference-style sheet with a collapse/expand handle, internal
 *   scrolling, fixed Directions/Book now actions, genuine rating/review count, locality +
 *   walk estimate, favorite and optional recent-booking line. It never shows a street
 *   address or access instructions (the slot data passed in is the approximate public
 *   projection). It sits above the map's bottom edge, which already clears BottomTabs, so
 *   it cannot cover the bottom navigation.
 *
 * Token classes only: the forced-dark /map wrapper resolves them to the dark palette,
 * while /park (where the same sheet is used) keeps the app theme.
 */
export type MapSlotSheetProps = {
  slot: Slot;
  /** Server-computed owner verification; only a strict true shows the Verified host badge. */
  verifiedHost?: boolean | null;
  /** "~4 min from you", already formatted by the caller. */
  walk: string | null;
  /** Window total or listed rate, already formatted. */
  priceText: string;
  /**
   * "Free for your time" (window available), "Open" (host open, no window), or a window
   * reason such as "Booked at that time" / "Outside this search area".
   */
  statusText?: string | null;
  onOpen: () => void;
  onClose: () => void;
  className?: string;
  /** Legacy CTA label. Defaults to "Book now"; /park uses "View details" for guest-first discovery. */
  openLabel?: string;
  /** `legacy` keeps /park unchanged; `discovery` renders the richer /map sheet. */
  mode?: "legacy" | "discovery";
  rating?: number | null;
  reviewCount?: number | null;
  favorited?: boolean;
  onToggleFavorite?: () => void;
  recentBookingLabel?: string | null;
  outsideFilters?: boolean;
  /** Only an authoritative active-window total ("₹100"); null → plain "Book now". */
  bookPriceText?: string | null;
  expanded?: boolean;
  onToggleExpand?: () => void;
  /** Available height between the search header and the map bottom, in pixels. */
  maxHeight?: number | null;
};

const DISCOVERY_SHEET_FALLBACK_MAX_HEIGHT = "calc(100dvh - 24rem)";

export function MapSlotSheet({
  slot,
  verifiedHost,
  walk,
  priceText,
  statusText,
  onOpen,
  onClose,
  className,
  openLabel = "Book now",
  mode = "legacy",
  rating,
  reviewCount,
  favorited,
  onToggleFavorite,
  recentBookingLabel,
  outsideFilters,
  bookPriceText,
  expanded = false,
  onToggleExpand,
  maxHeight,
}: MapSlotSheetProps) {
  if (mode === "discovery") {
    const canToggle = Boolean(onToggleExpand);
    const handleLabel = canToggle
      ? expanded
        ? "Collapse selected space details"
        : "Expand selected space details"
      : "Close selected space";
    return (
      <div
        role="region"
        aria-label={`Selected space: ${slot.name}`}
        data-map-discovery-sheet="true"
        className={[
          "animate-sheet-up absolute inset-x-0 bottom-0 z-20 mx-auto flex w-full flex-col overflow-hidden rounded-t-[28px] border-t border-border/70 bg-card text-foreground shadow-2xl",
          "motion-reduce:animate-none md:max-w-md lg:hidden",
          className ?? "",
        ].join(" ")}
        style={{
          maxHeight:
            maxHeight != null && Number.isFinite(maxHeight) && maxHeight > 0
              ? `${Math.round(maxHeight)}px`
              : DISCOVERY_SHEET_FALLBACK_MAX_HEIGHT,
        }}
      >
        <div className="relative flex h-11 shrink-0 items-center justify-center">
          <button
            type="button"
            onClick={onToggleExpand ?? onClose}
            aria-label={handleLabel}
            aria-expanded={canToggle ? expanded : undefined}
            className="flex h-11 w-28 flex-col items-center justify-center gap-0.5 text-muted-foreground"
          >
            <span aria-hidden className="h-1.5 w-10 rounded-full bg-muted-foreground/40" />
            {canToggle &&
              (expanded ? (
                <ChevronDown className="h-3.5 w-3.5" aria-hidden />
              ) : (
                <ChevronUp className="h-3.5 w-3.5" aria-hidden />
              ))}
          </button>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close selected space"
            className="absolute right-2 top-0 grid h-11 w-11 place-items-center rounded-full text-muted-foreground transition-colors hover:bg-muted"
          >
            <X className="h-4 w-4" aria-hidden />
          </button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pb-1">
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
            expanded={expanded}
          />
        </div>

        <div className="shrink-0 border-t border-border/60 bg-card px-4 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-2">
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

  const directionsUrl = buildDirectionsUrl(slot.lat, slot.lng, slot.name);
  const walkEta = walkEtaFromWalkLabel(walk);
  // Only a real availability verdict earns the green pill; reasons stay neutral.
  const isOpenStatus = statusText === "Free for your time" || statusText === "Open";
  const reasonStatus = statusText && !isOpenStatus ? statusText : null;
  const showFull = !statusText && slot.status === "full";

  return (
    <div
      role="region"
      aria-label={`Selected space: ${slot.name}`}
      className={[
        "animate-sheet-up absolute inset-x-0 bottom-0 z-20 rounded-t-[28px] border-t border-border/70 bg-card text-foreground shadow-2xl",
        "motion-reduce:animate-none lg:hidden",
        className ?? "",
      ].join(" ")}
    >
      <button
        type="button"
        onClick={onClose}
        aria-label="Close selected space"
        className="mx-auto flex h-11 w-24 items-center justify-center"
      >
        <span aria-hidden className="h-1.5 w-10 rounded-full bg-muted-foreground/40" />
      </button>

      <div className="flex items-start gap-3 px-4">
        {slot.photos[0] ? (
          <img
            src={slot.photos[0]}
            alt=""
            className="h-16 w-16 shrink-0 rounded-2xl object-cover"
          />
        ) : (
          <div className="h-16 w-16 shrink-0 rounded-2xl bg-muted" aria-hidden />
        )}

        <div className="min-w-0 flex-1">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-1.5">
                <h2 className="truncate text-[17px] font-black leading-tight">{slot.name}</h2>
                <VerifiedHostBadge verifiedHost={verifiedHost} />
                {isOpenStatus && (
                  <span
                    className={`inline-flex shrink-0 items-center rounded-full bg-success px-2 py-0.5 text-[10px] font-black text-success-foreground ${
                      statusText === "Open" ? "uppercase tracking-wider" : ""
                    }`}
                  >
                    {statusText}
                  </span>
                )}
                {reasonStatus && <span className="chip">{reasonStatus}</span>}
                {showFull && <span className="chip">Full</span>}
              </div>
              <div className="mt-0.5 truncate text-xs text-muted-foreground">
                {slot.approx_area}
                {walk ? ` · ${walk}` : ""}
              </div>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close selected space"
              className="-mr-1 -mt-1 grid h-9 w-9 shrink-0 place-items-center rounded-full bg-muted text-muted-foreground"
            >
              <X className="h-4 w-4" aria-hidden />
            </button>
          </div>

          <div className="mt-2 flex flex-wrap items-center gap-1.5">
            <span className="text-lg font-black tabular-nums">{priceText}</span>
            <span className="chip capitalize">{slot.vehicle_type}</span>
          </div>
        </div>
      </div>

      <div className="px-4 pb-[max(1rem,env(safe-area-inset-bottom))] pt-3">
        <div className="flex gap-2">
          {directionsUrl && (
            <a
              href={directionsUrl}
              target="_blank"
              rel="noopener noreferrer"
              aria-label={
                walkEta ? `Directions to ${slot.name} · ${walkEta}` : `Directions to ${slot.name}`
              }
              className={`flex min-h-11 ${walkEta ? "flex-[1.7]" : "flex-1"} items-center justify-center gap-1.5 rounded-2xl border border-border bg-muted/60 py-3 text-sm font-semibold text-foreground`}
            >
              <Navigation className="h-4 w-4 shrink-0" aria-hidden />
              <span>Directions{walkEta ? ` · ${walkEta}` : ""}</span>
            </a>
          )}
          <button
            type="button"
            onClick={onOpen}
            className="min-h-11 flex-1 rounded-2xl bg-primary py-3 text-sm font-bold text-primary-foreground shadow-lg"
          >
            {openLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
