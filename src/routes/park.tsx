import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import { ClientOnly } from "@/components/ClientOnly";
import { MapSlotSheet } from "@/components/MapSlotSheet";
import { PublicHeader } from "@/components/PublicHeader";
import SlotMap from "@/components/SlotMap";
import { listPublicSlotsFn } from "@/lib/public-slots.functions";
import type { PublicSlot } from "@/lib/public-slots";
import type { Slot } from "@/lib/queries";

const CHENNAI: [number, number] = [13.05, 80.24];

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
  const run = useServerFn(listPublicSlotsFn);
  const navigate = useNavigate();
  const [view, setView] = useState<"map" | "list">("map");
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const { data, isPending, isError } = useQuery({
    queryKey: ["public-slots"],
    queryFn: () => run({ data: { limit: 100 } }),
    staleTime: 60_000,
    retry: false,
  });

  const slots = (data ?? []).map(toMapSlot);
  const selected = slots.find((s) => s.id === selectedId) ?? null;
  const center: [number, number] = data?.[0]
    ? [data[0].public_lat, data[0].public_lng]
    : CHENNAI;

  // Nothing here needs an account: booking is the only step that does.
  const goSignIn = () => navigate({ to: "/auth", search: { next: "/park" } });

  return (
    <div className="mobile-shell">
      <PublicHeader />

      {/* Pin taps happen on a canvas, so the page state is announced in text. */}
      <p role="status" aria-live="polite" className="sr-only" data-testid="public-map-status">
        {isPending ? "Loading spaces." : `${data?.length ?? 0} spaces shown.`}{" "}
        No destination selected.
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
      </div>

      {isError && (
        <p role="alert" className="px-4 pb-2 text-sm">
          Spaces are unavailable right now. Please try again.
        </p>
      )}

      {view === "list" ? (
        <ul className="px-4 pb-6">
          {slots.map((slot) => (
            <li
              key={slot.id}
              className="flex items-center justify-between gap-3 border-b border-border py-3"
            >
              <div className="min-w-0">
                <div className="truncate font-semibold">{slot.name}</div>
                <div className="text-xs text-muted-foreground">
                  {slot.approx_area} · ₹{slot.hourly_rate}/hr
                </div>
              </div>
              <button
                type="button"
                onClick={goSignIn}
                aria-label={`Book ${slot.name}`}
                className="min-h-11 shrink-0 rounded-full bg-primary px-4 text-xs font-bold text-primary-foreground"
              >
                Book
              </button>
            </li>
          ))}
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
              selectedId={selectedId}
              onPinClick={setSelectedId}
              onMapClick={() => setSelectedId(null)}
            />
          </ClientOnly>
          {selected && (
            <MapSlotSheet
              slot={selected}
              walk={null}
              priceText={`₹${selected.hourly_rate}/hr`}
              statusText={null}
              onOpen={goSignIn}
              onClose={() => setSelectedId(null)}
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
