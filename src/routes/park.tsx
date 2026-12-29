import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useEffect, useMemo, useRef, useState } from "react";
import { ClientOnly } from "@/components/ClientOnly";
import { MapSlotSheet } from "@/components/MapSlotSheet";
import { PublicHeader } from "@/components/PublicHeader";
import SlotMap from "@/components/SlotMap";
import { VerifiedHostBadge } from "@/components/VerifiedHostBadge";
import { DURATION_LIMITS } from "@/lib/bookings.schema";
import { WINDOW_OUTSIDE_LABEL, isValidDuration, validateArriveValue } from "@/lib/map-helpers";
import {
  publicSlotsQueryKey,
  resolveSlotsAnchor,
  shouldRequestLocation,
  type GeoPoint,
} from "@/lib/public-map-anchor";
import type { QuoteReason } from "@/lib/quote";
import { listPublicSlotsFn } from "@/lib/public-slots.functions";
import type { PublicSlot } from "@/lib/public-slots";
import type { Slot } from "@/lib/queries";
import { searchSlotsForWindow } from "@/lib/search.functions";

const CHENNAI: [number, number] = [13.05, 80.24];
const SLOTS_LIMIT = 100;

const REASON_TEXT: Record<QuoteReason, string | null> = {
  ok: null,
  booked: "Booked at that time",
  closed: "Closed at that time",
  unavailable: "Not available",
  past: "Start time has passed",
};

const localInput = (ms: number) =>
  new Date(ms - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 16);

type WindowSearch = { startTime: string; duration: number };

export const Route = createFileRoute("/park")({
  ssr: false,
  component: PublicMapPage,
});

/**
 * `SlotMap` predates the public DTO and still takes a full `Slot`. Everything a guest
 * can see — id, name, area, approximate point, rates, rating, amenities, slot type —
 * comes from `PublicSlot`. The remaining fields are placeholders that no pin or sheet
 * reads, and none of them is a private value copied from the database.
 */
function toMapSlot(slot: PublicSlot): Slot {
  return {
    id: slot.id,
    name: slot.name,
    approx_area: slot.approx_area,
    lat: slot.public_lat,
    lng: slot.public_lng,
    hourly_rate: slot.hourly_rate,
    daily_rate: slot.daily_rate,
    monthly_rate: slot.monthly_rate,
    rating: slot.rating,
    covered: slot.covered,
    cctv: slot.cctv,
    disabled_access: slot.disabled_access,
    slot_type: slot.slot_type,
    owner_id: "",
    base_rate: 0,
    lot_id: null,
    bay_row: null,
    bay_col: null,
    bay_label: null,
    status: "open",
    vehicle_type: "car",
    vehicle_size_limit: "",
    photos: [],
    height_limit_cm: null,
    width_limit_cm: null,
    cancellation_policy: "flexible",
    archived: false,
    approval_status: "approved",
  } as unknown as Slot;
}

function PublicMapPage() {
  const runSlots = useServerFn(listPublicSlotsFn);
  const runSearch = useServerFn(searchSlotsForWindow);
  const navigate = useNavigate();
  const [view, setView] = useState<"map" | "list">("map");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [destination, setDestination] = useState<{
    lat: number;
    lng: number;
    label: string;
  } | null>(null);
  const [arrive, setArrive] = useState(() => localInput(Date.now() + 15 * 60_000));
  const [length, setLength] = useState(2);
  const [win, setWin] = useState<WindowSearch | null>(null);
  const [location, setLocation] = useState<GeoPoint | null>(null);
  const [locating, setLocating] = useState(false);
  const [locationNotice, setLocationNotice] = useState<string | null>(null);
  const geoRequestedRef = useRef(false);

  const lim = DURATION_LIMITS.hourly;
  const lengthOk = isValidDuration(length, lim);
  const arriveCheck = validateArriveValue(arrive);

  // Destination beats browser location, which beats the no-coordinate (top-rated) list.
  const anchor = resolveSlotsAnchor({ destination, location });

  function requestLocation(userAsked: boolean) {
    if (
      !shouldRequestLocation({
        destination,
        attempted: geoRequestedRef.current,
        userAsked,
      })
    ) {
      return;
    }
    geoRequestedRef.current = true;
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      if (userAsked) setLocationNotice("Location isn't available on this device.");
      return;
    }
    setLocating(true);
    if (userAsked) setLocationNotice(null);
    navigator.geolocation.getCurrentPosition(
      (position) => {
        setLocating(false);
        setLocationNotice(null);
        setLocation({ lat: position.coords.latitude, lng: position.coords.longitude });
      },
      (error) => {
        setLocating(false);
        // The automatic attempt stays silent — no toast, no alert, no blocking. Only an
        // explicit tap gets one muted line explaining why the pins did not move.
        if (userAsked) {
          setLocationNotice(
            error.code === error.PERMISSION_DENIED
              ? "Location permission is off — showing spaces for everyone."
              : "Couldn't get your location — showing spaces for everyone.",
          );
        }
      },
      { timeout: 8000 },
    );
  }

  // Mirror the signed-in map: ask once on mount, never on every render, and never while a
  // destination already anchors the search.
  useEffect(() => {
    requestLocation(false);
    // Mount-only on purpose: the automatic request must happen exactly once.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const { data, isPending, isError } = useQuery({
    queryKey: publicSlotsQueryKey({ destination, location, limit: SLOTS_LIMIT }),
    queryFn: () =>
      runSlots({
        data: {
          limit: SLOTS_LIMIT,
          ...(anchor ? { lat: anchor.lat, lng: anchor.lng } : {}),
        },
      }),
    staleTime: 60_000,
    retry: false,
  });

  const slots = useMemo(() => (data ?? []).map(toMapSlot), [data]);
  // PublicSlot carries the server-computed badge; the Slot DTO used by the map does not.
  const verifiedHostById = useMemo(
    () => new Map((data ?? []).map((slot) => [slot.id, slot.verifiedHost])),
    [data],
  );
  const selected = slots.find((s) => s.id === selectedId) ?? null;
  // One anchor for pins, window search and the camera: destination, then the visitor's
  // location, then the first pin, then Chennai. Clearing a destination re-anchors to the
  // location if we already have it.
  const center: [number, number] = anchor
    ? [anchor.lat, anchor.lng]
    : data?.[0]
      ? [data[0].public_lat, data[0].public_lng]
      : CHENNAI;

  const search = useQuery({
    queryKey: ["park-window-search", win, center[0], center[1]],
    enabled: !!win,
    queryFn: () =>
      runSearch({
        data: {
          startTime: win!.startTime,
          duration: win!.duration,
          rateType: "hourly",
          lat: center[0],
          lng: center[1],
        },
      }),
    staleTime: 60_000,
    retry: false,
  });

  const results = useMemo(
    () => new Map((search.data ?? []).map((result) => [result.slotId, result])),
    [search.data],
  );
  const windowActive = !!win && search.isSuccess;

  /**
   * Window prices are only ever what searchSlotsForWindow returned for this window; a
   * slot it did not return keeps an unknown verdict instead of being relabelled.
   */
  const windowPrices = useMemo(() => {
    if (!windowActive) return undefined;
    return new Map(
      slots.map((slot) => {
        const result = results.get(slot.id);
        return [
          slot.id,
          result
            ? {
                total: result.totalPrice,
                available: result.available,
                reasonText: REASON_TEXT[result.reason],
              }
            : { total: null, available: null, reasonText: WINDOW_OUTSIDE_LABEL },
        ] as const;
      }),
    );
  }, [windowActive, results, slots]);

  const openCount = windowActive
    ? slots.reduce((count, slot) => count + (results.get(slot.id)?.available ? 1 : 0), 0)
    : 0;
  const outsideCount = windowActive ? slots.filter((slot) => !results.get(slot.id)).length : 0;

  // Public details + availability + duration selection happen before any account step.
  // The current arrival/length are carried into the public detail page.
  function openSlot(id: string) {
    navigate({
      to: "/park/$id",
      params: { id },
      search: { arrive, length, rate: "hourly" },
    });
  }

  function handleDestinationChange(pick: { lat: number; lng: number; label: string }) {
    setDestination(pick);
  }

  function submitWindow() {
    if (!arriveCheck.ok || !lengthOk) return;
    setWin({
      startTime: new Date(Date.parse(arrive)).toISOString(),
      duration: length,
    });
  }

  const statusText = isPending
    ? "Loading spaces."
    : windowActive
      ? `${openCount} of ${slots.length} spaces available for your time.${
          outsideCount > 0
            ? ` ${outsideCount} ${outsideCount === 1 ? "space" : "spaces"} ${WINDOW_OUTSIDE_LABEL.toLowerCase()}.`
            : ""
        }`
      : `${data?.length ?? 0} spaces shown.`;

  return (
    <div className="mobile-shell">
      <PublicHeader />

      {/* Pin taps happen on a canvas, so the page state is announced in text. */}
      <p role="status" aria-live="polite" className="sr-only" data-testid="public-map-status">
        {statusText}{" "}
        {destination ? `Destination: ${destination.label}.` : "No destination selected."}
        {!destination && location ? " Using your location." : ""}
        {win ? " Time search active." : ""}
      </p>

      <div className="flex items-center gap-2 px-4 pb-2">
        <button
          type="button"
          onClick={() => setView("map")}
          aria-pressed={view === "map"}
          className={`min-h-11 rounded-full px-4 text-xs font-semibold ${view === "map" ? "bg-foreground text-background" : "bg-muted text-muted-foreground"}`}
        >
          Map
        </button>
        <button
          type="button"
          onClick={() => setView("list")}
          aria-pressed={view === "list"}
          className={`min-h-11 rounded-full px-4 text-xs font-semibold ${view === "list" ? "bg-foreground text-background" : "bg-muted text-muted-foreground"}`}
        >
          List
        </button>
        {!destination && (
          <button
            type="button"
            onClick={() => requestLocation(true)}
            disabled={locating}
            aria-label="Use my location"
            className="ml-auto min-h-11 rounded-full border border-border px-4 text-xs font-semibold disabled:opacity-60"
          >
            {locating ? "Locating…" : "Use my location"}
          </button>
        )}
      </div>

      {locationNotice && !destination && (
        <p className="px-4 pb-2 text-xs text-muted-foreground">{locationNotice}</p>
      )}

      {destination && (
        <div className="mx-4 mb-2 flex items-center justify-between gap-2 rounded-xl border border-border px-3 py-2 text-xs">
          <span className="truncate font-semibold">Near {destination.label}</span>
          <button
            type="button"
            onClick={() => setDestination(null)}
            aria-label="Clear destination"
            className="min-h-11 px-2 font-semibold text-muted-foreground"
          >
            Clear
          </button>
        </div>
      )}

      <form
        aria-label="When do you need parking?"
        onSubmit={(e) => {
          e.preventDefault();
          submitWindow();
        }}
        className="mx-4 mb-3 rounded-2xl border border-border p-3"
      >
        <div className="flex flex-wrap items-end gap-2 text-xs">
          <label className="min-w-[10rem] flex-1">
            <span className="block font-semibold text-muted-foreground">When? Arrive</span>
            <input
              type="datetime-local"
              value={arrive}
              onChange={(e) => setArrive(e.target.value)}
              className="mt-1 min-h-11 w-full rounded-xl border border-input bg-background px-2"
            />
          </label>
          <label className="w-28">
            <span className="block font-semibold text-muted-foreground">Length (hours)</span>
            <input
              type="number"
              min={lim.min}
              max={lim.max}
              step={lim.step}
              value={length}
              onChange={(e) => setLength(Number(e.target.value))}
              aria-invalid={!lengthOk}
              className="mt-1 min-h-11 w-full rounded-xl border border-input bg-background px-2"
            />
          </label>
          <button
            type="submit"
            disabled={!lengthOk || !arriveCheck.ok || search.isFetching}
            className="min-h-11 rounded-full bg-primary px-4 font-semibold text-primary-foreground disabled:opacity-60"
          >
            {search.isFetching ? "Searching…" : "Search"}
          </button>
          {win && (
            <button
              type="button"
              onClick={() => setWin(null)}
              aria-label="Clear time search"
              className="min-h-11 rounded-full border border-border px-3 font-semibold"
            >
              Clear
            </button>
          )}
        </div>
        {!lengthOk && (
          <p className="mt-1 text-xs">
            Length must be {lim.min}–{lim.max} hours in half-hour steps.
          </p>
        )}
        {!arriveCheck.ok && <p className="mt-1 text-xs">{arriveCheck.message}</p>}
        {win && search.isError && (
          <p role="alert" className="mt-1 text-xs">
            Search failed. Please try again.
          </p>
        )}
      </form>

      {isError && (
        <p role="alert" className="px-4 pb-2 text-sm">
          Spaces are unavailable right now. Please try again.
        </p>
      )}

      {view === "list" ? (
        <ul className="px-4 pb-6">
          {slots.map((slot) => {
            const result = windowActive ? results.get(slot.id) : undefined;
            const priceLabel = windowActive
              ? result
                ? result.available
                  ? `₹${result.totalPrice} total`
                  : (REASON_TEXT[result.reason] ?? "Not available")
                : WINDOW_OUTSIDE_LABEL
              : `₹${slot.hourly_rate}/hr`;
            return (
              <li
                key={slot.id}
                className="flex items-center justify-between gap-3 border-b border-border py-3"
              >
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="truncate font-semibold">{slot.name}</span>
                    <VerifiedHostBadge verifiedHost={verifiedHostById.get(slot.id)} />
                  </div>
                  <div className="text-xs text-muted-foreground">
                    {slot.approx_area} · {priceLabel}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => openSlot(slot.id)}
                  aria-label={`View details for ${slot.name}`}
                  className="min-h-11 shrink-0 rounded-full bg-primary px-4 text-xs font-bold text-primary-foreground"
                >
                  View details
                </button>
              </li>
            );
          })}
        </ul>
      ) : (
        <div className="relative h-[60vh] min-h-80">
          <ClientOnly
            fallback={<div className="p-6 text-sm text-muted-foreground">Loading map…</div>}
          >
            <SlotMap
              slots={slots}
              center={center}
              rate="hourly"
              windowPrices={windowPrices}
              destination={destination}
              onDestinationChange={handleDestinationChange}
              selectedId={selectedId}
              onPinClick={setSelectedId}
              onMapClick={() => setSelectedId(null)}
            />
          </ClientOnly>
          {selected && (
            <MapSlotSheet
              slot={selected}
              verifiedHost={verifiedHostById.get(selected.id) === true}
              walk={null}
              priceText={
                windowPrices?.get(selected.id)?.total != null
                  ? `₹${windowPrices.get(selected.id)!.total} total`
                  : `₹${selected.hourly_rate}/hr`
              }
              statusText={
                windowActive && windowPrices?.get(selected.id)
                  ? windowPrices.get(selected.id)!.available
                    ? "Free for your time"
                    : windowPrices.get(selected.id)!.reasonText
                  : null
              }
              onOpen={() => openSlot(selected.id)}
              onClose={() => setSelectedId(null)}
              openLabel="View details"
            />
          )}
        </div>
      )}

      <p className="px-4 py-4 text-xs text-muted-foreground">
        Look around for free. We ask you to sign in only when you book a space.
      </p>
    </div>
  );
}
