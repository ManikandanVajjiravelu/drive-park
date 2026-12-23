import { useEffect, useRef, useState } from "react";
import type { Slot } from "@/lib/queries";
import {
  loadGoogleMaps,
  mapStyleFor,
  onGoogleMapsAuthFailure,
  pinIcon,
  pinPalette,
  pinStatus,
  pricePinIcon,
  resetGoogleMapsLoader,
  type PinPalette,
  type RateKind,
} from "@/lib/google-maps";
import { useTheme } from "next-themes";
import { AlertTriangle } from "lucide-react";
import {
  applyPlaceAutocompleteTheme,
  attachPlaceAutocomplete,
  clearPlaceAutocomplete,
} from "@/lib/place-autocomplete";
import { WINDOW_OUTSIDE_LABEL, type LatLng } from "@/lib/map-helpers";

/** Camera moves we make ourselves (initial center, destination select, pin focus). */
const PROGRAMMATIC_MOVE_MS = 600;

/**
 * Pins are SVG data URLs, so they need resolved colours. `pinPalette()` reads the root
 * document, which is wrong when the page forces dark with a scoped `.dark` wrapper (the
 * /map shell). Read the same token names from the nearest `.dark` ancestor instead; when
 * there is none (/park in light mode), the caller falls back to the root palette.
 *
 * On the scoped /map shell two tokens are overridden so pins stay readable in forced
 * dark: `outside` uses the dark muted surface (not the light muted-foreground, which
 * would be light grey with cream text) and `ink` uses the dark accent ink for the EV bolt
 * and pin outline. /park and app-dark (`.dark` on <html>) keep the original mapping.
 */
function paletteFromElement(element: Element | null, scopedShell: boolean): PinPalette | null {
  if (!element) return null;
  const read = (name: string, fallback: string) =>
    getComputedStyle(element).getPropertyValue(name).trim() || fallback;
  return {
    available: read("--success", "CanvasText"),
    taken: read("--destructive", "CanvasText"),
    outside: read(scopedShell ? "--muted" : "--muted-foreground", "GrayText"),
    selected: read("--primary", "Highlight"),
    ev: read("--accent", "Highlight"),
    ink: read(scopedShell ? "--accent-foreground" : "--foreground", "CanvasText"),
    text: read("--success-foreground", "Canvas"),
  };
}

/** Fit padding floors on the mobile forced-dark shell. */
export const MIN_FIT_TOP = 80;
export const MIN_FIT_BOTTOM = 96;
/** Keep at least this much map visible between the header card and BottomTabs. */
export const MIN_VISIBLE_MAP_PX = 140;

/**
 * Keep a measured fit padding valid: never below the mobile floors (80 top / 96 bottom,
 * which clears the BottomTabs fallback) and never leaving less than MIN_VISIBLE_MAP_PX of
 * map between the header card and the tabs. When space is short the top padding is
 * reduced first; a non-positive map height leaves the values unchanged.
 */
export function clampFitPadding(
  padding: { top: number; bottom: number },
  mapHeight: number,
): { top: number; bottom: number } {
  const finite = (value: number, fallback: number) => (Number.isFinite(value) ? value : fallback);
  const top = Math.max(MIN_FIT_TOP, finite(padding.top, MIN_FIT_TOP));
  const bottom = Math.max(MIN_FIT_BOTTOM, finite(padding.bottom, MIN_FIT_BOTTOM));
  if (!Number.isFinite(mapHeight) || mapHeight <= 0) return { top, bottom };
  const maxSum = Math.max(MIN_FIT_TOP + MIN_FIT_BOTTOM, mapHeight - MIN_VISIBLE_MAP_PX);
  if (top + bottom <= maxSum) return { top, bottom };
  const clampedTop = Math.max(MIN_FIT_TOP, Math.min(top, maxSum - bottom));
  const clampedBottom = Math.max(MIN_FIT_BOTTOM, Math.min(bottom, maxSum - clampedTop));
  return { top: clampedTop, bottom: clampedBottom };
}

export type MapViewport = { lat: number; lng: number };

export type MapFitRequest = {
  id: string;
  anchor: LatLng;
  points: LatLng[];
};

export default function SlotMap({
  slots,
  center,
  onDestinationChange,
  destination,
  here,
  fitRequest,
  fitPadding,
  onUserGesture,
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
  /** @deprecated Pin taps open the existing sheet through `onPinClick`. */
  onSelect?: (id: string) => void;
  onDestinationChange?: (loc: { lat: number; lng: number; label: string }) => void;
  /** Single source of truth: null removes the pin and clears the typed text. */
  destination?: { lat: number; lng: number; label: string } | null;
  /** The driver's GPS fix, drawn as a dot plus accuracy circle. */
  here?: { lat: number; lng: number; accuracyMeters: number } | null;
  /** One fit per window search; the caller decides whether it is still welcome. */
  fitRequest?: MapFitRequest | null;
  /**
   * Measured fit padding for the mobile scoped-dark shell, provided by map.tsx. When
   * present it is clamped with `clampFitPadding`; when omitted (/park) or null (desktop /
   * before the first measurement) the original fallback applies.
   */
  fitPadding?: { top: number; bottom: number } | null;
  /** A real user drag or zoom, as opposed to one of our own camera moves. */
  onUserGesture?: () => void;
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
  const placeEl = useRef<HTMLDivElement>(null);
  const placeAutocompleteRef = useRef<google.maps.places.PlaceAutocompleteElement | null>(null);
  const mapRef = useRef<google.maps.Map | null>(null);
  const markersRef = useRef<Map<string, google.maps.Marker>>(new Map());
  const destMarkerRef = useRef<google.maps.Marker | null>(null);
  const hereMarkerRef = useRef<google.maps.Marker | null>(null);
  const hereCircleRef = useRef<google.maps.Circle | null>(null);
  const lastFitKeyRef = useRef<string | null>(null);
  const [ready, setReady] = useState(false);
  const [loadError, setLoadError] = useState<null | "load" | "auth">(null);
  const [attempt, setAttempt] = useState(0);
  // Latest requested center, applied whenever the map becomes ready.
  const centerRef = useRef(center);
  centerRef.current = center;
  // Callbacks live in refs so the map and its listeners are created exactly once.
  const onViewportChangeRef = useRef(onViewportChange);
  onViewportChangeRef.current = onViewportChange;
  const onDestinationChangeRef = useRef(onDestinationChange);
  onDestinationChangeRef.current = onDestinationChange;
  const onUserGestureRef = useRef(onUserGesture);
  onUserGestureRef.current = onUserGesture;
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
  const [scopedDark, setScopedDark] = useState(false);
  // effectiveDark covers both the app theme (<html class="dark">) and a page-scoped
  // `.dark` wrapper such as the forced-dark /map shell. next-themes only sees the former.
  const isDark = resolvedTheme === "dark" || scopedDark;
  const darkScope = mapEl.current?.closest(".dark") ?? null;
  // Only the page-scoped `.dark` wrapper (the /map shell) gets the contrast override;
  // <html class="dark"> (/park or app dark) keeps the original palette mapping.
  const scopedShell = Boolean(darkScope && darkScope !== document.documentElement);
  // One computed-style pass per render, not one per pin. The marker effect depends on
  // isDark, so a Day/Night switch (or the scoped wrapper) rebuilds pins with fresh tokens.
  const palette = paletteFromElement(darkScope, scopedShell) ?? pinPalette();

  useEffect(() => {
    setScopedDark(Boolean(mapEl.current?.closest(".dark")));
  }, []);

  useEffect(() => onGoogleMapsAuthFailure(() => setLoadError("auth")), []);

  useEffect(() => {
    let cancelled = false;
    setLoadError((e) => (e === "auth" ? e : null));
    loadGoogleMaps()
      .then((g) => {
        if (cancelled || !mapEl.current) return;
        const c = centerRef.current;
        // Read the DOM directly here (an effect may run before scopedDark state commits):
        // the nearest `.dark` ancestor is either the forced-dark page wrapper or <html>.
        const effectiveDark = resolvedTheme === "dark" || Boolean(mapEl.current.closest(".dark"));
        // The white Zoom +/- buttons read wrong on the dark phone layout; mobile keeps
        // pinch zoom, desktop keeps the control (synced across the lg breakpoint below).
        const desktopLayout = window.matchMedia("(min-width: 64rem)").matches;
        markProgrammaticMove();
        mapRef.current = new g.maps.Map(mapEl.current, {
          center: { lat: c[0], lng: c[1] },
          zoom: 14,
          styles: mapStyleFor(effectiveDark),
          disableDefaultUI: true,
          zoomControl: desktopLayout,
          gestureHandling: "greedy",
          clickableIcons: false,
        });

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

        // A real drag always counts as the driver moving the camera. zoom_changed also fires
        // for our own fit/centre calls, so it is ignored inside the programmatic window.
        mapRef.current.addListener("dragstart", () => onUserGestureRef.current?.());
        mapRef.current.addListener("zoom_changed", () => {
          if (Date.now() < suppressIdleUntil.current) return;
          onUserGestureRef.current?.();
        });

        if (placeEl.current) {
          void attachPlaceAutocomplete(g, placeEl.current, {
            placeholder: "Search a destination",
            dark: effectiveDark,
            noClearButton: true,
            onPick: (pick) => {
              // A typed destination moves the camera on purpose: suppress the idle echo.
              markProgrammaticMove();
              if (pick.viewport) mapRef.current!.fitBounds(pick.viewport);
              else {
                mapRef.current!.setCenter({ lat: pick.lat, lng: pick.lng });
                mapRef.current!.setZoom(15);
              }
              // The marker itself is driven by the `destination` prop, so clearing the
              // destination in the parent removes it without a second source of truth.
              onDestinationChangeRef.current?.({
                lat: pick.lat,
                lng: pick.lng,
                label: pick.displayName ?? pick.formattedAddress ?? "Destination",
              });
            },
          }).then((element) => {
            placeAutocompleteRef.current = element;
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
    lastFitKeyRef.current = null;
    setLoadError(null);
    setAttempt((n) => n + 1);
  }

  useEffect(() => {
    mapRef.current?.setOptions({ styles: mapStyleFor(isDark) });
    if (placeAutocompleteRef.current) {
      applyPlaceAutocompleteTheme(placeAutocompleteRef.current, isDark);
    }
  }, [isDark, ready]);

  // Keep the Zoom +/- buttons in step with the lg breakpoint: hidden on phones/tablets
  // (pinch zoom still works), shown on desktop. Visual option only — no loader changes.
  useEffect(() => {
    if (!ready || !mapRef.current) return;
    const desktop = window.matchMedia("(min-width: 64rem)");
    const syncZoomControl = () => mapRef.current?.setOptions({ zoomControl: desktop.matches });
    syncZoomControl();
    desktop.addEventListener("change", syncZoomControl);
    return () => desktop.removeEventListener("change", syncZoomControl);
  }, [ready]);

  // Destination pin is derived from the prop, never from the pick event, so a parent
  // `destination = null` both removes the pin and empties the widget's own input.
  useEffect(() => {
    if (!ready) return;
    const g = (window as unknown as { google?: typeof google }).google;
    destMarkerRef.current?.setMap(null);
    destMarkerRef.current = null;
    if (!destination) {
      clearPlaceAutocomplete(placeAutocompleteRef.current);
      return;
    }
    if (!g?.maps || !mapRef.current) return;
    destMarkerRef.current = new g.maps.Marker({
      position: { lat: destination.lat, lng: destination.lng },
      map: mapRef.current,
      icon: {
        url: pinIcon(palette.selected, palette.ev),
        scaledSize: new g.maps.Size(40, 48),
        anchor: new g.maps.Point(20, 46),
      },
      title: destination.label,
      zIndex: 999,
    });
  }, [destination?.lat, destination?.lng, destination?.label, ready, isDark]); // eslint-disable-line react-hooks/exhaustive-deps

  // "You are here": a dot plus the GPS accuracy radius. Rebuilt only when the fix moves.
  useEffect(() => {
    if (!ready) return;
    const g = (window as unknown as { google?: typeof google }).google;
    hereCircleRef.current?.setMap(null);
    hereCircleRef.current = null;
    hereMarkerRef.current?.setMap(null);
    hereMarkerRef.current = null;
    if (!here || !g?.maps || !mapRef.current) return;
    hereCircleRef.current = new g.maps.Circle({
      center: { lat: here.lat, lng: here.lng },
      radius: here.accuracyMeters,
      map: mapRef.current,
      fillColor: palette.selected,
      fillOpacity: 0.12,
      strokeColor: palette.selected,
      strokeOpacity: 0.35,
      strokeWeight: 1,
      clickable: false,
    });
    hereMarkerRef.current = new g.maps.Marker({
      position: { lat: here.lat, lng: here.lng },
      map: mapRef.current,
      title: "You are here",
      zIndex: 1000,
      icon: {
        path: g.maps.SymbolPath.CIRCLE,
        scale: 7,
        fillColor: palette.selected,
        fillOpacity: 1,
        strokeColor: palette.text,
        strokeWeight: 2,
      },
    });
  }, [here?.lat, here?.lng, here?.accuracyMeters, ready, isDark]); // eslint-disable-line react-hooks/exhaustive-deps

  // One fit per window search (and again when the measured fit padding changes): map.tsx
  // issues a new fitRequest id for a new window/re-anchor and includes the view, while a
  // refetch keeps the same id and a pan during the fetch withholds the fit.
  useEffect(() => {
    if (!ready || !fitRequest || !mapRef.current || !mapEl.current) return;
    const g = (window as unknown as { google?: typeof google }).google;
    if (!g?.maps) return;

    // On the mobile forced-dark shell the padding is measured from the real DOM by
    // map.tsx. Until the first measurement arrives, defer the fit (so the camera never
    // moves twice); desktop and /park use the original fallback values untouched.
    const darkScope = mapEl.current.closest(".dark");
    const mobileScopedShell =
      Boolean(darkScope && darkScope !== document.documentElement) &&
      window.matchMedia("(max-width: 1023.98px)").matches;
    if (fitPadding === null && mobileScopedShell) return;

    const rawPadding = fitPadding ?? { top: mobileScopedShell ? 280 : 80, bottom: 80 };
    const mapHeight = mapEl.current.getBoundingClientRect().height;
    const padding = fitPadding ? clampFitPadding(fitPadding, mapHeight) : rawPadding;
    const fitKey = `${fitRequest.id}|${padding.top}|${padding.bottom}`;
    if (lastFitKeyRef.current === fitKey) return;
    lastFitKeyRef.current = fitKey;

    markProgrammaticMove();
    if (fitRequest.points.length === 0) {
      mapRef.current.setCenter(fitRequest.anchor);
      mapRef.current.setZoom(15);
      return;
    }
    const bounds = new g.maps.LatLngBounds();
    bounds.extend(fitRequest.anchor);
    for (const point of fitRequest.points) bounds.extend(point);
    mapRef.current.fitBounds(bounds, {
      top: padding.top,
      right: 32,
      bottom: padding.bottom,
      left: 32,
    });
  }, [fitRequest, ready, fitPadding]);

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
      // A slot the search did not return has no verdict: it is "outside this search area",
      // drawn neutral and dimmed, never as a green/open space or as unavailable.
      const known = w != null && w.available != null;
      const outside = !!windowPrices && !known;
      const priceText = known ? `₹${w!.total}` : `₹${listed}`;
      const unavailable = known ? w!.available === false : !outside && isFull;
      const status = pinStatus({ available: !unavailable, outside });
      const isEv = s.slot_type === "ev";
      const pin = pricePinIcon(status, priceText, palette, { selected: isSelected, ev: isEv });
      const icon = {
        url: pin.url,
        // The selected pin is drawn slightly larger so the card/pin link is visible.
        scaledSize: new g.maps.Size(pin.width, isSelected ? 46 : 38),
        anchor: new g.maps.Point(pin.width / 2, isSelected ? 44 : 36),
      };
      const evSuffix = isEv ? " · EV charging" : "";
      const title = known
        ? `${s.name} · ${priceText} total for your time · ${w!.available ? "Available" : (w!.reasonText ?? "Not available")}${evSuffix}`
        : outside
          ? `${s.name} · ${WINDOW_OUTSIDE_LABEL}${evSuffix}`
          : `${s.name} · listed rate ${priceText} per ${unit} · ${isFull ? "Full" : "Open"}${evSuffix}`;
      let m = existing.get(s.id);
      if (!m) {
        m = new g.maps.Marker({
          position: { lat: s.lat, lng: s.lng },
          map: mapRef.current!,
          icon,
          opacity: unavailable || outside ? 0.55 : 1,
          title,
        });
        // A pin tap has exactly one destination: the existing bottom sheet.
        m.addListener("click", () => onPinClickRef.current?.(s.id));
        existing.set(s.id, m);
      } else {
        m.setPosition({ lat: s.lat, lng: s.lng });
        m.setIcon(icon);
        m.setOpacity(unavailable || outside ? 0.55 : 1);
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
  }, [slots, ready, isDark, rate, windowPrices, selectedId]);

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
      <div className="absolute top-3 left-3 right-3 z-30">
        <div ref={placeEl} className="w-full [&_gmp-place-autocomplete]:w-full" />
      </div>
    </div>
  );
}
