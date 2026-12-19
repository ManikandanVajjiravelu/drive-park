import { Navigation, X } from "lucide-react";
import type { Slot } from "@/lib/queries";
import { buildDirectionsUrl } from "@/lib/map-helpers";
import { VerifiedHostBadge } from "@/components/VerifiedHostBadge";

/**
 * The selected-space sheet that slides up over the map.
 *
 * Presentational and deliberately physics-free: a CSS keyframe animates it in, and the
 * handle is a close control rather than a draggable affordance the app cannot honour.
 * No backdrop, so the map above it stays pannable while the sheet is open.
 */
export type MapSlotSheetProps = {
  slot: Slot;
  /** Server-computed owner verification; only a strict true shows the Verified host badge. */
  verifiedHost?: boolean | null;
  /** "~4 min from you", already formatted by the caller. */
  walk: string | null;
  /** Window total or listed rate, already formatted. */
  priceText: string;
  /** Small badge under the price, e.g. "Free for your time". */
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

  return (
    <div
      role="region"
      aria-label={`Selected space: ${slot.name}`}
      className={[
        "animate-sheet-up absolute inset-x-0 bottom-0 z-20 rounded-t-3xl border-t border-border bg-card",
        "shadow-[0_-12px_40px_-20px_rgba(0,0,0,0.5)] motion-reduce:animate-none lg:hidden",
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
          <img src={slot.photos[0]} alt="" className="h-16 w-16 shrink-0 rounded-xl object-cover" />
        ) : (
          <div className="h-16 w-16 shrink-0 rounded-xl bg-muted" aria-hidden />
        )}

        <div className="min-w-0 flex-1">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-1.5">
                <h2 className="truncate font-bold">{slot.name}</h2>
                <VerifiedHostBadge verifiedHost={verifiedHost} />
              </div>
              <div className="truncate text-xs text-muted-foreground">
                {slot.approx_area}
                {walk ? ` · ${walk}` : ""}
              </div>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close selected space"
              className="-mr-1 -mt-1 grid h-9 w-9 shrink-0 place-items-center rounded-full bg-muted"
            >
              <X className="h-4 w-4" aria-hidden />
            </button>
          </div>

          <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
            <span className="text-base font-black tabular-nums">{priceText}</span>
            {statusText && <span className="chip">{statusText}</span>}
            {slot.status === "full" && <span className="chip">Full</span>}
            <span className="chip capitalize">{slot.vehicle_type}</span>
          </div>
        </div>
      </div>

      <div className="px-4 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-3">
        <div className="flex gap-2">
          {directionsUrl && (
            <a
              href={directionsUrl}
              target="_blank"
              rel="noopener noreferrer"
              aria-label={`Directions to ${slot.name}`}
              className="flex min-h-11 flex-1 items-center justify-center gap-1.5 rounded-2xl border border-border py-3 text-sm font-semibold"
            >
              <Navigation className="h-4 w-4" aria-hidden />
              Directions
            </a>
          )}
          <button
            type="button"
            onClick={onOpen}
            className="min-h-11 flex-1 rounded-2xl bg-primary py-3 font-bold text-primary-foreground"
          >
            View details
          </button>
        </div>
      </div>
    </div>
  );
}
