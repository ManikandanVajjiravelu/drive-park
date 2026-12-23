import { Navigation, X } from "lucide-react";
import type { Slot } from "@/lib/queries";
import { buildDirectionsUrl } from "@/lib/map-helpers";
import { VerifiedHostBadge } from "@/components/VerifiedHostBadge";

/**
 * The short walk ETA for the Directions link, parsed from the existing walk label
 * ("~400m - about 5 min walk to Phoenix Mall" → "~5 min walk"). Labels for distances past
 * the walking range ("~1.5 km to …") have no minutes, and /park passes walk = null, so both
 * return null → plain "Directions". No routing API or new data is involved.
 */
export function walkEtaFromWalkLabel(walk: string | null | undefined): string | null {
  if (!walk) return null;
  const match = walk.match(/about (\d+) min walk/);
  if (!match || Number(match[1]) < 1) return null;
  return `~${match[1]} min walk`;
}

/**
 * The selected-space sheet that slides up over the map.
 *
 * Presentational and deliberately physics-free: a CSS keyframe animates it in, and the
 * handle is a close control rather than a draggable affordance the app cannot honour.
 * No backdrop, so the map above it stays pannable while the sheet is open.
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
};

export function MapSlotSheet({
  slot,
  verifiedHost,
  walk,
  priceText,
  statusText,
  onOpen,
  onClose,
  className,
}: MapSlotSheetProps) {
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
            Book now
          </button>
        </div>
      </div>
    </div>
  );
}
