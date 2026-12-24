import {
  Bike,
  Car,
  Check,
  Filter as FilterIcon,
  Heart,
  MapPin,
  Navigation,
  Star,
  Zap,
} from "lucide-react";
import type { Slot } from "@/lib/queries";
import { POLICY_META, slotAmenities } from "@/lib/amenities";
import { buildDirectionsUrl } from "@/lib/map-helpers";
import { shortWalkLabel, vehicleTypeLabel, walkEtaFromWalkLabel } from "@/lib/map-discovery";
import { VerifiedHostBadge } from "@/components/VerifiedHostBadge";

function clearanceText(cm: number | null | undefined): string | null {
  if (cm == null || !Number.isFinite(cm) || cm <= 0) return null;
  return cm >= 100 ? `${(cm / 100).toFixed(1)} m` : `${Math.round(cm)} cm`;
}

export type ParkingDetailsProps = {
  slot: Slot;
  /** Server-computed owner verification; only a strict true shows the Verified host badge. */
  verifiedHost?: boolean | null;
  /** Existing walk label ("~400m - about 5 min walk to …"); walking time only. */
  walk: string | null;
  /** Authoritative window total, or the listed rate, already formatted. */
  priceText: string;
  /**
   * "Free for your time" (window available), "Open" (host open, no window), or a window
   * reason such as "Booked at that time" / "Outside this search area".
   */
  statusText?: string | null;
  /** Real slot rating (0 = no reviews yet); never fabricated. */
  rating?: number | null;
  /** Genuine count from the existing per-slot reviews query; null while loading/unknown. */
  reviewCount?: number | null;
  favorited?: boolean;
  onToggleFavorite?: () => void;
  /** Genuine "You booked here …" line; omitted unless confirmed by own reservations. */
  recentBookingLabel?: string | null;
  /** True when the selected space is hidden by the current filters (deep link/chip change). */
  outsideFilters?: boolean;
  /** Expanded sheet / desktop panel: shows the genuine photo and extra real details. */
  expanded?: boolean;
};

/**
 * Shared selected-space details body used by both the mobile /map sheet and the desktop
 * side panel, so both surfaces show the same honest data from the same helpers. No street
 * address or access instructions are ever shown here: `slot` comes from the approximate
 * public projection, so only `approx_area` and the existing walk estimate are available.
 */
export function ParkingDetails({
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
  expanded,
}: ParkingDetailsProps) {
  const isOpenStatus = statusText === "Free for your time" || statusText === "Open";
  const reasonStatus = statusText && !isOpenStatus ? statusText : null;
  const showFull = !statusText && slot.status === "full";
  const hasRating = typeof rating === "number" && rating > 0;
  const shownReviews = typeof reviewCount === "number" && reviewCount > 0 ? reviewCount : null;
  const walkSummary = shortWalkLabel(walk);
  const VehicleIcon = slot.vehicle_type === "bike" ? Bike : Car;
  const clearance = [
    clearanceText(slot.height_limit_cm) ? `${clearanceText(slot.height_limit_cm)} height` : null,
    clearanceText(slot.width_limit_cm) ? `${clearanceText(slot.width_limit_cm)} width` : null,
  ].filter(Boolean);
  const policyLabel = POLICY_META[slot.cancellation_policy]?.label;
  const hasGoodToKnow = Boolean(slot.vehicle_size_limit || clearance.length > 0 || policyLabel);
  const photo = slot.photos[0] ?? null;
  const showExpanded = Boolean(expanded) && (photo != null || hasGoodToKnow);

  return (
    <div className="min-w-0">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-1.5">
            <h2 className="min-w-0 break-words text-[19px] font-black leading-tight">
              {slot.name}
            </h2>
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
        </div>
        {onToggleFavorite && (
          <button
            type="button"
            onClick={onToggleFavorite}
            aria-label={favorited ? "Remove from saved" : "Save spot"}
            aria-pressed={Boolean(favorited)}
            className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-muted text-foreground transition-colors hover:bg-muted/70"
          >
            <Heart
              className={`h-[18px] w-[18px] ${favorited ? "fill-primary text-primary" : ""}`}
              aria-hidden
            />
          </button>
        )}
      </div>

      <div className="mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-[11px] text-muted-foreground">
        {hasRating ? (
          <span
            className="inline-flex items-center gap-1"
            aria-label={`${rating.toFixed(1)} out of 5${
              shownReviews != null
                ? ` from ${shownReviews} ${shownReviews === 1 ? "review" : "reviews"}`
                : ""
            }`}
          >
            <Star className="h-3.5 w-3.5 fill-accent text-accent" aria-hidden />
            <span className="font-bold tabular-nums text-foreground">{rating.toFixed(1)}</span>
            {shownReviews != null && <span>({shownReviews})</span>}
          </span>
        ) : (
          <span>No reviews yet</span>
        )}
        <span aria-hidden>·</span>
        <span className="inline-flex min-w-0 items-center gap-1">
          <MapPin className="h-3.5 w-3.5 shrink-0" aria-hidden />
          <span>{slot.approx_area}</span>
        </span>
        {walkSummary && (
          <>
            <span aria-hidden>·</span>
            <span>{walkSummary}</span>
          </>
        )}
      </div>

      <div className="mt-2 flex flex-wrap items-center gap-1.5">
        <span className="text-xl font-black tabular-nums">{priceText}</span>
        <span className="chip">
          <VehicleIcon className="h-3.5 w-3.5" aria-hidden />
          {vehicleTypeLabel(slot.vehicle_type)}
        </span>
        {slotAmenities(slot).map((amenity) => (
          <span key={amenity.key} className="chip">
            <amenity.icon className="h-3.5 w-3.5" aria-hidden />
            {amenity.label}
          </span>
        ))}
        {slot.slot_type === "ev" && (
          <span className="chip">
            <Zap className="h-3.5 w-3.5" aria-hidden />
            EV Charging
          </span>
        )}
      </div>

      {outsideFilters && (
        <p
          role="status"
          className="mt-2 flex items-start gap-2 rounded-xl border border-accent/40 bg-accent/10 px-3 py-1.5 text-xs font-semibold text-foreground"
        >
          <FilterIcon className="h-3.5 w-3.5 shrink-0 text-accent" aria-hidden />
          <span>This place is outside your active filters.</span>
        </p>
      )}

      {recentBookingLabel && (
        <p className="mt-2 flex items-center gap-2 rounded-xl border border-success/30 bg-success/10 px-3 py-1.5 text-xs font-semibold text-foreground">
          <Check className="h-4 w-4 shrink-0 text-success" aria-hidden />
          <span>{recentBookingLabel}</span>
        </p>
      )}

      {showExpanded && (
        <div className="mt-2 space-y-3">
          {photo && (
            <img
              src={photo}
              alt=""
              className="h-36 w-full rounded-2xl object-cover"
              loading="lazy"
            />
          )}
          {hasGoodToKnow && (
            <div className="rounded-xl border border-border/60 bg-muted/40 p-3">
              <div className="mb-2 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                Good to know
              </div>
              <dl className="grid grid-cols-2 gap-x-3 gap-y-2 text-xs">
                {slot.vehicle_size_limit && (
                  <div>
                    <dt className="text-muted-foreground">Vehicle fit</dt>
                    <dd className="font-semibold text-foreground">{slot.vehicle_size_limit}</dd>
                  </div>
                )}
                {clearance.length > 0 && (
                  <div>
                    <dt className="text-muted-foreground">Clearance</dt>
                    <dd className="font-semibold text-foreground">{clearance.join(" · ")}</dd>
                  </div>
                )}
                {policyLabel && (
                  <div>
                    <dt className="text-muted-foreground">Cancellation</dt>
                    <dd className="font-semibold text-foreground">{policyLabel}</dd>
                  </div>
                )}
              </dl>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export type ParkingDetailsActionsProps = {
  slot: Slot;
  /** Existing walk label; only walking minutes are ever extracted from it. */
  walk: string | null;
  /** Primary CTA price suffix: only an authoritative active-window total ("₹100"). */
  bookPriceText?: string | null;
  onOpen: () => void;
};

/**
 * Shared Directions + Book now row. Directions reuses the existing Google Maps handoff and
 * walk estimate (clearly labelled walking time); Book now opens the existing /slot/$id
 * booking flow — the sheet never submits a booking or computes its own total. The CTA only
 * carries a price when the active-window quote supplied an authoritative total.
 */
export function ParkingDetailsActions({
  slot,
  walk,
  bookPriceText,
  onOpen,
}: ParkingDetailsActionsProps) {
  const directionsUrl = buildDirectionsUrl(slot.lat, slot.lng, slot.name);
  const walkEta = walkEtaFromWalkLabel(walk);
  // Side-by-side from 360px (fits at 360 with 13px labels); stacked below that so both
  // actions stay fully visible and tappable at 320px instead of clipping the CTA.
  return (
    <div className="flex flex-col gap-2 min-[360px]:flex-row">
      {directionsUrl && (
        <a
          href={directionsUrl}
          target="_blank"
          rel="noopener noreferrer"
          aria-label={
            walkEta ? `Directions to ${slot.name} · ${walkEta}` : `Directions to ${slot.name}`
          }
          className={`flex min-h-11 w-full items-center justify-center gap-1.5 rounded-2xl border border-border bg-muted/60 px-2 py-3 text-[13px] font-semibold text-foreground min-[360px]:w-auto ${
            walkEta ? "min-[360px]:flex-[1.6]" : "min-[360px]:flex-1"
          }`}
        >
          <Navigation className="h-4 w-4 shrink-0" aria-hidden />
          <span className="whitespace-nowrap">Directions{walkEta ? ` · ${walkEta}` : ""}</span>
        </a>
      )}
      <button
        type="button"
        onClick={onOpen}
        className="min-h-11 w-full whitespace-nowrap rounded-2xl bg-primary px-2 py-3 text-[13px] font-bold text-primary-foreground shadow-lg transition-colors hover:bg-primary/90 min-[360px]:w-auto min-[360px]:flex-1"
      >
        {bookPriceText ? `Book Now · ${bookPriceText}` : "Book now"}
      </button>
    </div>
  );
}
