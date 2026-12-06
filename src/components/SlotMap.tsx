import { useEffect, useRef, useState } from "react";
import type { Slot } from "@/lib/queries";
import {
  loadGoogleMaps,
  mapStyleFor,
  onGoogleMapsAuthFailure,
  pinIcon,
  pricePinIcon,
  resetGoogleMapsLoader,
  type RateKind,
} from "@/lib/google-maps";
import { useTheme } from "next-themes";
import { Search, AlertTriangle } from "lucide-react";
import { locationSchema, validate } from "@/lib/validation";

/** Camera moves we make ourselves (initial center, destination select, pin focus). */
const PROGRAMMATIC_MOVE_MS = 600;

export type MapViewport = { lat: number; lng: number };

export default function SlotMap({
  slots,
  center,
  onSelect,
  onDestinationChange,
  rate = "hourly",
  onShowList,
  windowPrices,
  selectedId,
  onViewportChange,
  onPinClick,
  onMapClick,
}: {
  slots: Slot[];
  center: [number, number];
  onSelect: (id: string) => void;
  onDestinationChange?: (loc: { lat: number; lng: number; label: string }) => void;
  /** Rate type whose listed price is shown on each pin. */
  rate?: RateKind;
  onShowList?: () => void;
  /** Active time window: total for the window per slot (replaces the listed rate on pins). */
  windowPrices?: Map<
    string,
    { total: number | null; available: boolean | null; reasonText: string | null }
  >;
  /** Pin selection, shared with the bottom sheet so pin and sheet stay in sync. */
  selectedId?: string | null;
  /** Where the camera settled. Reporting only — this never triggers a search. */
  onViewportChange?: (viewport: MapViewport) => void;
  onPinClick?: (id: string) => void;
  /** A tap on empty map: the caller uses it to dismiss the selected-space sheet. */
  onMapClick?: () => void;
}) {
  const mapEl = useRef<HTMLDivElement>(null);
  const searchEl = useRef<HTMLInputElement>(null);
  const mapRef = useRef<google.maps.Map | null>(null);
  const markersRef = useRef<Map<string, google.maps.Marker>>(new Map());
  const destMarkerRef = useRef<google.maps.Marker | null>(null);
  const infoRef = useRef<google.maps.InfoWindow | null>(null);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [ready, setReady] = useState(false);
  const [loadError, setLoadError] = useState<null | "load" | "auth">(null);
  const [attempt, setAttempt] = useState(0);
  // Latest requested center, applied whenever the map becomes ready.
  const centerRef = useRef(center);
  centerRef.current = center;
  // Callbacks live in refs so the map and its listeners are created exactly once.
  const onViewportChangeRef = useRef(onViewportChange);
  onViewportChangeRef.current = onViewportChange;
  const onPinClickRef = useRef(onPinClick);
  onPinClickRef.current = onPinClick;
  const onMapClickRef = useRef(onMapClick);
  onMapClickRef.current = onMapClick;
  /**
   * Idle fires for our own camera moves too. Anything inside this window is therefore
   * ignored, so a destination select (or focusing a pin) never looks like the driver
   * panning and never offers "search this area".
   */
  const suppressIdleUntil = useRef(0);
  const markProgrammaticMove = () => {
    suppressIdleUntil.current = Date.now() + PROGRAMMATIC_MOVE_MS;
  };
  const { resolvedTheme } = useTheme();
  const isDark = resolvedTheme === "dark";

  useEffect(() => onGoogleMapsAuthFailure(() => setLoadError("auth")), []);

  useEffect(() => {
    let cancelled = false;
    setLoadError((e) => (e === "auth" ? e : null));
    loadGoogleMaps()
      .then((g) => {
        if (cancelled || !mapEl.current) return;
        const c = centerRef.current;
        markProgrammaticMove();
        mapRef.current = new g.maps.Map(mapEl.current, {
          center: { lat: c[0], lng: c[1] },
          zoom: 14,
          styles: mapStyleFor(document.documentElement.classList.contains("dark")),
          disableDefaultUI: true,
          zoomControl: true,
          gestureHandling: "greedy",
          clickableIcons: false,
        });
        infoRef.current = new g.maps.InfoWindow();

        // Viewport reporting only. The search function is never called from here: the
        // driver's single request comes from the "search this area" pill in map.tsx,
        // which is also where the 400 ms pill debounce and the rate limit live.
        // Marker taps do not bubble to the map in the Maps JS API, so this fires on empty
        // map taps only — exactly the "dismiss the selected-space sheet" gesture.
        mapRef.current.addListener("click", () => {
          onMapClickRef.current?.();
        });

        mapRef.current.addListener("idle", () => {
          if (Date.now() < suppressIdleUntil.current) return;
          const at = mapRef.current?.getCenter();
          if (!at) return;
          onViewportChangeRef.current?.({ lat: at.lat(), lng: at.lng() });
        });

        if (searchEl.current && g.maps.places?.Autocomplete) {
          const ac = new g.maps.places.Autocomplete(searchEl.current, {
            fields: ["geometry", "name", "formatted_address"],
            componentRestrictions: { country: "in" },
          });
          ac.bindTo("bounds", mapRef.current);
          ac.addListener("place_changed", () => {
            const p = ac.getPlace();
            const loc = p.geometry?.location;
            if (!loc) return;
            // A typed destination moves the camera on purpose: suppress the idle echo.
            markProgrammaticMove();
            if (p.geometry?.viewport) mapRef.current!.fitBounds(p.geometry.viewport);
            else {
              mapRef.current!.setCenter(loc);
              mapRef.current!.setZoom(15);
            }
            if (destMarkerRef.current) destMarkerRef.current.setMap(null);
            destMarkerRef.current = new g.maps.Marker({
              position: loc,
              map: mapRef.current!,
              icon: {
                url: pinIcon("#443A78", "#F2A522"),
                scaledSize: new g.maps.Size(40, 48),
                anchor: new g.maps.Point(20, 46),
              },
              title: p.name || "Destination",
              zIndex: 999,
            });
            onDestinationChange?.({
              lat: loc.lat(),
              lng: loc.lng(),
              label: p.name || p.formatted_address || "Destination",
            });
          });
        }
        setReady(true);
      })
      .catch(() => {
        if (!cancelled) setLoadError((e) => e ?? "load");
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [attempt]);

  function retry() {
    resetGoogleMapsLoader();
    setLoadError(null);
    setAttempt((n) => n + 1);
  }

  useEffect(() => {
    mapRef.current?.setOptions({ styles: mapStyleFor(isDark) });
  }, [isDark, ready]);

  /**
   * Google Maps only measures its container when told to, so a container that changes size
   * without the window resizing renders as a grey box. That is load-bearing here: the map
   * column is `hidden` behind the List view on mobile (0 x 0) and becomes a 2/3 pane at lg,
   * and the checkout/detail layouts reflow on navigation.
   *
   * ResizeObserver sees container-only changes; the window listeners cover older browsers
   * and orientation changes. Work is coalesced to one frame, and triggering a resize does
   * not change the container's size, so this cannot loop.
   */
  useEffect(() => {
    if (!ready || !mapEl.current) return;
    const container = mapEl.current;
    let frame = 0;

    const refresh = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const g = (window as unknown as { google?: typeof google }).google;
        if (!g || !mapRef.current) return;
        // There is no public Map#resize() in the JS API; this is the documented trigger.
        g.maps.event.trigger(mapRef.current, "resize");
      });
    };

    const observer =
      typeof ResizeObserver !== "undefined" ? new ResizeObserver(() => refresh()) : null;
    observer?.observe(container);
    window.addEventListener("resize", refresh);
    window.addEventListener("orientationchange", refresh);

    return () => {
      cancelAnimationFrame(frame);
      observer?.disconnect();
      window.removeEventListener("resize", refresh);
      window.removeEventListener("orientationchange", refresh);
    };
  }, [ready]);

  useEffect(() => {
    if (!ready || !mapRef.current) return;
    markProgrammaticMove();
    mapRef.current.setCenter({ lat: center[0], lng: center[1] });
  }, [center[0], center[1], ready]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!ready || !mapRef.current || !(window as unknown as { google?: typeof google }).google)
      return;
    const g = (window as unknown as { google: typeof google }).google;
    const existing = markersRef.current;
    const seen = new Set<string>();

    slots.forEach((s) => {
      seen.add(s.id);
      const isFull = s.status === "full";
      const listed = Number((s as unknown as Record<string, number>)[`${rate}_rate`]) || 0;
      const w = windowPrices?.get(s.id);
      const unit = rate === "hourly" ? "hour" : rate === "daily" ? "day" : "month";
      const isSelected = s.id === selectedId;
      // A slot the search did not return has no window total and no verdict: keep showing
      // its listed rate as an unknown, never as "unavailable".
      const known = w != null && w.total != null;
      const priceText = known ? `₹${w!.total}` : `₹${listed}`;
      const unavailable = known ? w!.available === false : isFull;
      const color = known ? (w!.available ? "#1FA35A" : "#8A8496") : isFull ? "#E85D3D" : "#1FA35A";
      const pin = pricePinIcon(color, priceText, isDark ? "#F0ECF8" : "#241F3D");
      const icon = {
        url: pin.url,
        // The selected pin is drawn slightly larger so the card/pin link is visible.
        scaledSize: new g.maps.Size(pin.width, isSelected ? 46 : 38),
        anchor: new g.maps.Point(pin.width / 2, isSelected ? 44 : 36),
      };
      const title = known
        ? `${s.name} · ${priceText} total for your time · ${w!.available ? "Available" : (w!.reasonText ?? "Not available")}`
        : `${s.name} · listed rate ${priceText} per ${unit} · ${isFull ? "Full" : "Open"}${windowPrices ? " · not in this area's results" : ""}`;
      let m = existing.get(s.id);
      if (!m) {
        m = new g.maps.Marker({
          position: { lat: s.lat, lng: s.lng },
          map: mapRef.current!,
          icon,
          opacity: unavailable ? 0.55 : 1,
          title,
        });
        m.addListener("click", () => {
          onPinClickRef.current?.(s.id);
          const ink = isDark ? "#F0ECF8" : "#2A2438";
          const sub = isDark ? "#a9a1c0" : "#6b6478";
          infoRef.current?.setContent(
            `<div style="font-family:Inter,sans-serif;min-width:180px;color:${ink}">
               <div style="font-weight:800">${escapeHtml(s.name)}</div>
               <div style="font-size:12px;color:${sub};margin-top:2px">${escapeHtml(s.approx_area || "")}</div>
               <div style="margin-top:6px;font-weight:700">₹${s.hourly_rate}<span style="color:${sub};font-weight:500">/hr</span> · <span style="color:${isFull ? "#E85D3D" : "#1FA35A"}">${isFull ? "Full" : "Open"}</span></div>
               <button id="usop-view-${s.id}" style="margin-top:8px;width:100%;background:#F2A522;color:#241F3D;border:none;padding:8px 10px;border-radius:8px;font-weight:700;cursor:pointer">View details</button>
             </div>`,
          );
          infoRef.current?.open({ map: mapRef.current!, anchor: m! });
          g.maps.event.addListenerOnce(infoRef.current!, "domready", () => {
            document
              .getElementById(`usop-view-${s.id}`)
              ?.addEventListener("click", () => onSelect(s.id));
          });
        });
        existing.set(s.id, m);
      } else {
        m.setPosition({ lat: s.lat, lng: s.lng });
        m.setIcon(icon);
        m.setOpacity(unavailable ? 0.55 : 1);
        m.setTitle(title);
      }
      // Selected pin draws above the others; everything else keeps Google's default order.
      if (isSelected) m.setZIndex(1000);
      else m.setZIndex(undefined);
    });

    existing.forEach((m, id) => {
      if (!seen.has(id)) {
        m.setMap(null);
        existing.delete(id);
      }
    });
  }, [slots, ready, onSelect, isDark, rate, windowPrices, selectedId]);

  // Focusing a card must not move the map unless its pin is actually off-screen.
  useEffect(() => {
    if (!ready || !mapRef.current || !selectedId) return;
    const position = markersRef.current.get(selectedId)?.getPosition();
    if (!position) return;
    const bounds = mapRef.current.getBounds();
    if (bounds && !bounds.contains(position)) {
      markProgrammaticMove();
      mapRef.current.panTo(position);
    }
  }, [selectedId, ready]);

  return (
    <div className="relative w-full h-full min-h-[60vh] lg:min-h-0">
      <div ref={mapEl} className="absolute inset-0" />
      {loadError && (
        <div
          role="alert"
          className="absolute inset-0 z-20 grid place-items-center bg-background/95 p-6"
        >
          <div className="max-w-sm text-center space-y-3">
            <AlertTriangle className="w-8 h-8 mx-auto text-destructive" aria-hidden />
            <p className="font-bold">
              {loadError === "auth"
                ? "The map is unavailable right now (map access was refused)."
                : "The map couldn't load."}
            </p>
            <p className="text-sm text-muted-foreground">
              {loadError === "auth"
                ? "This is a setup problem on our side, such as the map key or billing. You can still browse spaces as a list."
                : "Check your connection and try again, or browse spaces as a list."}
            </p>
            <div className="flex gap-2 justify-center">
              {loadError === "load" && (
                <button
                  onClick={retry}
                  className="min-h-11 px-4 rounded-full bg-primary text-primary-foreground font-semibold text-sm"
                >
                  Retry
                </button>
              )}
              {onShowList && (
                <button
                  onClick={onShowList}
                  className="min-h-11 px-4 rounded-full border border-border font-semibold text-sm"
                >
                  Show list instead
                </button>
              )}
            </div>
          </div>
        </div>
      )}
      <div className="absolute top-3 left-3 right-3 z-10">
        <div className="flex items-center gap-2 bg-card text-card-foreground rounded-full shadow-lg px-3 py-2 border border-border">
          <Search className="w-4 h-4 text-muted-foreground" />
          <input
            aria-label="Search a destination"
            ref={searchEl}
            placeholder="Search a destination"
            aria-invalid={!!searchError}
            onChange={(e) => {
              const v = e.target.value;
              setSearchError(v.length === 0 ? null : validate(locationSchema, v));
            }}
            className="flex-1 outline-none text-sm bg-transparent"
          />
        </div>
        {searchError && (
          <p className="mt-1 ml-3 text-xs font-semibold text-destructive drop-shadow">
            {searchError}
          </p>
        )}
      </div>
    </div>
  );
}

function escapeHtml(s: string) {
  return s.replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!,
  );
}
