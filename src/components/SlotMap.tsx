import { useEffect, useRef, useState, type RefObject } from "react";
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
  SELECTED_PIN_HEIGHT,
  type PinPalette,
  type RateKind,
} from "@/lib/google-maps";
import { useTheme } from "next-themes";
import { AlertTriangle, Layers, LocateFixed, Minus, Plus } from "lucide-react";
import {
  applyPlaceAutocompleteTheme,
  attachPlaceAutocomplete,
  clearPlaceAutocomplete,
} from "@/lib/place-autocomplete";
import { WINDOW_OUTSIDE_LABEL, type LatLng } from "@/lib/map-helpers";
import { placeMapLayersButton } from "@/lib/map-discovery";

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

/* ------------------------------------------------- selected pin label + controls */

/** Longest selected-pin name (in code points) before it is truncated with an ellipsis. */
export const PIN_NAME_MAX_CHARS = 20;

/** Static top offset (px) for the map-error copy before fitPadding is measured (search header ≈ 192 + 16). */
const ERROR_TOP_FALLBACK = 208;
/** The bottom sheet's stable selector; used only to measure its height for sheet-aware pan. */
const SHEET_SELECTOR = '[role="region"][aria-label^="Selected space:"]';
/** Fallback card bottom (px) for the sheet-aware pan when fitPadding is not measured yet. */
const FALLBACK_HEADER_BOTTOM = 366;
/** Shared styling for the mobile right-edge map controls. */
const MAP_CONTROL_BUTTON =
  "grid h-11 w-11 place-items-center rounded-full bg-card/95 text-foreground shadow-lg ring-1 ring-border/60 backdrop-blur transition active:scale-95";

/** Mobile map-controls geometry (must match the 44px buttons + gap-2 classes in the JSX). */
const MAP_CONTROL_SIZE = 44;
const MAP_CONTROLS_GAP = 8;
const MAP_CONTROLS_STACK_HEIGHT = 3 * MAP_CONTROL_SIZE + 2 * MAP_CONTROLS_GAP; // 148
const MAP_CONTROLS_BOTTOM_GAP = 16; // the previous bottom-4 anchor
const MAP_CONTROLS_CARD_GAP = 8;
const MAP_CONTROLS_TABS_GAP = 4;
/** Header card / BottomTabs selectors used to measure the controls' safe band. */
const HEADER_CARD_SELECTOR = "[data-map-header-card]";
const BOTTOM_TABS_SELECTOR = 'nav[aria-label="Main"]';

export type PinLabelInput = {
  /** The price text already shown on the pin, e.g. "₹50" or "₹100". */
  priceText: string;
  name: string;
  rate: RateKind;
  /** True when priceText is a window total (not the listed rate for the active rate). */
  isWindowTotal: boolean;
};

/**
 * The selected pin's two-line label: price on top, "<unit> · <name>" below. No window →
 * "/hr", "/day" or "/mo" for the active rate; a window result is a total, so it reads
 * "total · <name>" (never a misleading "/hr"). Names longer than PIN_NAME_MAX_CHARS are
 * truncated on code points with an ellipsis so the label fits the SVG bubble.
 */
export function formatPinLabel({ priceText, name, rate, isWindowTotal }: PinLabelInput): {
  price: string;
  sub: string;
} {
  const unit = rate === "hourly" ? "/hr" : rate === "daily" ? "/day" : "/mo";
  const kind = isWindowTotal ? "total" : unit;
  const chars = Array.from(name.trim());
  const shortName =
    chars.length > PIN_NAME_MAX_CHARS
      ? `${chars
          .slice(0, PIN_NAME_MAX_CHARS - 1)
          .join("")
          .trimEnd()}…`
      : chars.join("");
  return { price: priceText, sub: shortName ? `${kind} · ${shortName}` : kind };
}

export type SelectedPinPanInput = {
  /** Pin anchor screen Y, relative to the map pane. */
  pinY: number;
  mapHeight: number;
  /** Top of the open sheet in map-pane coordinates (mapHeight when no sheet). */
  sheetTop: number;
  /** Bottom of the floating header card in map-pane coordinates. */
  headerBottom: number;
  /** Height of the selected pin's bubble above its anchor. */
  pinHeight: number;
  margin?: number;
};

/**
 * Vertical screen delta for `map.panBy(0, delta)` so the selected pin (bubble + anchor)
 * sits in the comfortable band between the header card and an open bottom sheet:
 *   [headerBottom + margin + pinHeight, sheetTop - margin]
 * Returns 0 when the pin is already inside that band, the band midpoint when it is
 * outside, and — when there is not enough room for the full bubble (short/landscape) — a
 * best-effort target with the anchor above the sheet (or 0 when nothing sensible fits).
 */
export function selectedPinPanDelta({
  pinY,
  mapHeight,
  sheetTop,
  headerBottom,
  pinHeight,
  margin = 8,
}: SelectedPinPanInput): number {
  if (
    !Number.isFinite(mapHeight) ||
    mapHeight <= 0 ||
    !Number.isFinite(pinY) ||
    !Number.isFinite(sheetTop) ||
    !Number.isFinite(headerBottom)
  ) {
    return 0;
  }
  const minY = headerBottom + margin + pinHeight;
  const maxY = sheetTop - margin;
  if (minY <= maxY) {
    if (pinY >= minY && pinY <= maxY) return 0;
    return pinY - (minY + maxY) / 2;
  }
  // Infeasible band: at least keep the anchor above the sheet; no-op if it already is, or
  // if the sheet starts above the card (nothing sensible to aim for).
  if (pinY <= maxY) return 0;
  const target = maxY;
  if (target < headerBottom + margin) return 0;
  return pinY - target;
}

export type SheetPanHeaderInput = {
  /** Live header-card bottom in map-pane pixels (the compact card while the sheet is open). */
  headerCardBottom?: number | null;
  /** Measured fitPadding.top; while the sheet is open it can still hold the full-card value. */
  fitPaddingTop?: number | null;
};

/**
 * Header-card bottom for the sheet-aware pin pan. While the sheet is open the floating card
 * is compact, so the live header-card rect wins; fitPadding measurement is paused while the
 * sheet is open and may still hold the full-card value. Fall back to fitPadding.top - 16,
 * then the static card bottom.
 */
export function sheetPanHeaderBottom({
  headerCardBottom,
  fitPaddingTop,
}: SheetPanHeaderInput): number {
  if (
    typeof headerCardBottom === "number" &&
    Number.isFinite(headerCardBottom) &&
    headerCardBottom > 0
  ) {
    return headerCardBottom;
  }
  if (typeof fitPaddingTop === "number" && Number.isFinite(fitPaddingTop)) {
    return Math.max(0, fitPaddingTop - 16);
  }
  return FALLBACK_HEADER_BOTTOM;
}

export type MapControlsPlacement = {
  /** Top of the controls cluster, in map-pane pixels. */
  top: number;
  /** True when the vertical stack cannot fit between the card and BottomTabs. */
  horizontal: boolean;
};

/**
 * Place the three mobile map controls (44px buttons) so all are fully visible between the
 * floating header card and BottomTabs. Preferred: the bottom-right vertical stack (148px),
 * raised until its top is at least 8px below the card and kept at least 4px above the tabs.
 * Real phones lose height to browser chrome; when the vertical stack cannot fit, fall back
 * to a horizontal 3-button row at the bottom-right (44px tall), which still keeps all three
 * buttons on screen. Returns null for non-finite/non-positive geometry (CSS bottom-4 fallback).
 */
export function placeMapControls({
  mapHeight,
  cardBottom,
  tabsTop,
}: {
  mapHeight: number;
  cardBottom: number;
  tabsTop: number;
}): MapControlsPlacement | null {
  if (
    !Number.isFinite(mapHeight) ||
    mapHeight <= 0 ||
    !Number.isFinite(cardBottom) ||
    !Number.isFinite(tabsTop)
  ) {
    return null;
  }
  const minTop = cardBottom + MAP_CONTROLS_CARD_GAP;
  const maxBottom = tabsTop - MAP_CONTROLS_TABS_GAP;
  // 1) Preferred vertical stack, raised only as far as the card requires.
  const verticalTop = Math.max(
    mapHeight - MAP_CONTROLS_BOTTOM_GAP - MAP_CONTROLS_STACK_HEIGHT,
    minTop,
  );
  if (verticalTop + MAP_CONTROLS_STACK_HEIGHT <= maxBottom) {
    return { top: verticalTop, horizontal: false };
  }
  // 2) Not enough vertical room: a single 44px row between card and tabs.
  const rowTop = Math.max(mapHeight - MAP_CONTROLS_BOTTOM_GAP - MAP_CONTROL_SIZE, minTop);
  const clampedRowTop = Math.min(rowTop, maxBottom - MAP_CONTROL_SIZE);
  return { top: Math.max(0, clampedRowTop), horizontal: true };
}

/** True only for the page-scoped forced-dark /map shell (never <html class="dark"> or /park). */
function isScopedShell(element: Element | null): boolean {
  const scope = element?.closest(".dark") ?? null;
  return Boolean(scope && scope !== document.documentElement);
}

/** Pin anchor screen Y relative to the map pane, from the current projection. */
function pinScreenY(
  map: google.maps.Map,
  position: google.maps.LatLng,
  mapHeight: number,
): number | null {
  const projection = map.getProjection();
  const center = map.getCenter();
  if (!projection || !center) return null;
  const centerWorld = projection.fromLatLngToPoint(center);
  const pinWorld = projection.fromLatLngToPoint(position);
  if (!centerWorld || !pinWorld) return null;
  return pinWorld.y - centerWorld.y + mapHeight / 2;
}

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
  onFitSettled,
  onPinClick,
  onMapClick,
  onLocate,
  placeMountRef,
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
  /**
   * The programmatic fit's own idle: the camera centre after the fit settles. Unlike
   * onViewportChange this fires even inside the programmatic suppression window, so the
   * caller can re-baseline "search this area" after a fit and never mistake the fit's
   * camera movement for a user pan. Omitted by /park.
   */
  onFitSettled?: (viewport: MapViewport) => void;
  onPinClick?: (id: string) => void;
  /** A tap on empty map: the caller uses it to dismiss the selected-space sheet. */
  onMapClick?: () => void;
  /**
   * Mobile right-edge controls (locate, zoom in/out) only render when this is provided;
   * map.tsx passes it on /map and owns the locate behaviour. /park omits it.
   */
  onLocate?: () => void;
  /**
   * Optional external mount for the destination autocomplete widget. /map places it inside
   * the reference-style floating search bar; when omitted (/park) SlotMap keeps rendering
   * its own top overlay exactly as before.
   */
  placeMountRef?: RefObject<HTMLDivElement | null>;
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
  /** A fit has moved the camera and its own idle has not been reported yet. */
  const fitIdlePendingRef = useRef(false);
  const [ready, setReady] = useState(false);
  const [loadError, setLoadError] = useState<null | "load" | "auth">(null);
  const [attempt, setAttempt] = useState(0);
  const [controlsPlacement, setControlsPlacement] = useState<MapControlsPlacement | null>(null);
  const hasLocate = Boolean(onLocate);
  // Lightweight Roadmap/Satellite switch: Google mapTypeId only, no map recreation.
  const [mapType, setMapType] = useState<"roadmap" | "satellite">("roadmap");
  const mapTypeRef = useRef(mapType);
  mapTypeRef.current = mapType;
  const layersPlacement = placeMapLayersButton(controlsPlacement);
  // Latest requested center, applied whenever the map becomes ready.
  const centerRef = useRef(center);
  centerRef.current = center;
  // Callbacks live in refs so the map and its listeners are created exactly once.
  const onViewportChangeRef = useRef(onViewportChange);
  onViewportChangeRef.current = onViewportChange;
  const onFitSettledRef = useRef(onFitSettled);
  onFitSettledRef.current = onFitSettled;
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
          mapTypeId: mapTypeRef.current,
        });

        // Viewport reporting only. The search function is never called from here: the
        // driver's single request comes from the "search this area" pill in map.tsx,
        // which is also where the 400 ms pill debounce and the rate limit live.
        // Marker taps do not bubble to the map in the Maps JS API, so this fires on empty
        // map taps only — exactly the "dismiss the selected-space sheet" gesture.
        mapRef.current.addListener("click", () => {
          onMapClickRef.current?.();
        });

        // The fit's own idle is the only camera move that establishes the "search this
        // area" baseline. It is reported separately (and even inside the suppression
        // window), so a programmatic fit can never be mistaken for a user pan.
        const reportFitSettled = () => {
          fitIdlePendingRef.current = false;
          suppressIdleUntil.current = 0;
          const at = mapRef.current?.getCenter();
          if (!at) return;
          const next = { lat: at.lat(), lng: at.lng() };
          if (onFitSettledRef.current) onFitSettledRef.current(next);
          else onViewportChangeRef.current?.(next);
        };

        mapRef.current.addListener("idle", () => {
          const at = mapRef.current?.getCenter();
          if (!at) return;
          if (fitIdlePendingRef.current) {
            reportFitSettled();
            return;
          }
          if (Date.now() < suppressIdleUntil.current) return;
          onViewportChangeRef.current?.({ lat: at.lat(), lng: at.lng() });
        });

        // A real drag always counts as the driver moving the camera. zoom_changed also fires
        // for our own fit/centre calls, so it is ignored inside the programmatic window.
        // If the driver grabs the map before the fit's idle lands, treat the current camera
        // as the settled fit baseline first, then count the drag as a user gesture.
        mapRef.current.addListener("dragstart", () => {
          if (fitIdlePendingRef.current) reportFitSettled();
          onUserGestureRef.current?.();
        });
        mapRef.current.addListener("zoom_changed", () => {
          if (Date.now() < suppressIdleUntil.current) return;
          onUserGestureRef.current?.();
        });

        // /map mounts the widget inside its floating search bar; /park keeps the internal
        // top overlay. The mount element exists before the lazy map loads either way.
        const placeMount = placeMountRef?.current ?? placeEl.current;
        if (placeMount) {
          void attachPlaceAutocomplete(g, placeMount, {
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
    fitIdlePendingRef.current = false;
    setLoadError(null);
    setAttempt((n) => n + 1);
  }

  useEffect(() => {
    mapRef.current?.setOptions({ styles: mapStyleFor(isDark) });
    if (placeAutocompleteRef.current) {
      applyPlaceAutocompleteTheme(placeAutocompleteRef.current, isDark);
    }
  }, [isDark, ready]);

  // Roadmap ↔ Satellite without recreating the map or touching markers/pins. Applied after
  // a retry/recreation too (creation reads mapTypeRef).
  useEffect(() => {
    if (!ready || !mapRef.current) return;
    mapRef.current.setOptions({ mapTypeId: mapType });
  }, [mapType, ready]);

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
    // Restoring a destination from the URL / Back-Forward writes the label into the
    // Google-owned input; a fresh pick has already filled it, so this is a no-op then.
    if (placeAutocompleteRef.current && placeAutocompleteRef.current.value !== destination.label) {
      try {
        placeAutocompleteRef.current.value = destination.label;
      } catch {
        // The widget owns its input; the destination state/marker still update.
      }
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
    fitIdlePendingRef.current = true;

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
      // The two-line selected label is a /map-only treatment: scopedShell is false for
      // /park (and app-dark <html>), which keeps the original selected ring + 46px scale.
      const selectedLabel =
        isSelected && scopedShell
          ? formatPinLabel({ priceText, name: s.name, rate, isWindowTotal: known })
          : null;
      const pin = pricePinIcon(status, selectedLabel?.price ?? priceText, palette, {
        selected: isSelected,
        ev: isEv,
        subLabel: selectedLabel?.sub,
      });
      const scaledHeight = selectedLabel ? pin.height : isSelected ? 46 : 38;
      const icon = {
        url: pin.url,
        // Selected pins draw above the rest: the legacy ring is scaled to 46px; the /map
        // two-line bubble keeps its own 58px canvas so the price + name stay readable.
        scaledSize: new g.maps.Size(pin.width, scaledHeight),
        anchor: new g.maps.Point(pin.width / 2, scaledHeight - 2),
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
  }, [slots, ready, isDark, rate, windowPrices, selectedId, scopedShell]);

  /**
   * Selecting a pin must keep it visible. On the mobile /map shell the open bottom sheet
   * covers the lower map, so pan just enough to put the selected pin (bubble + anchor) in
   * the band between the header card and the sheet; already-comfortable pins don't move.
   * Desktop, /park, or any failed measurement keep the original off-screen-only panTo.
   */
  useEffect(() => {
    if (!ready || !mapRef.current || !selectedId || !mapEl.current) return;
    const map = mapRef.current;
    const position = markersRef.current.get(selectedId)?.getPosition();
    if (!position) return;

    if (isScopedShell(mapEl.current) && window.matchMedia("(max-width: 1023.98px)").matches) {
      const sheet = document.querySelector<HTMLElement>(SHEET_SELECTOR);
      const mapRect = mapEl.current.getBoundingClientRect();
      if (sheet && mapRect.height > 0 && sheet.offsetHeight > 0) {
        // offsetHeight (not rect.top) avoids the slide-in transform while the sheet animates.
        const pinY = pinScreenY(map, position, mapRect.height);
        if (pinY != null) {
          // fitPadding measurement is paused while the sheet is open; use the live header
          // rect (search bar + chips) so the band sits between the header bottom and the
          // sheet top.
          const headerEl = document.querySelector<HTMLElement>(HEADER_CARD_SELECTOR);
          const headerRect = headerEl?.getBoundingClientRect();
          const headerBottom = sheetPanHeaderBottom({
            headerCardBottom:
              headerRect && headerRect.height > 0
                ? Math.max(0, headerRect.bottom - mapRect.top)
                : null,
            fitPaddingTop: fitPadding ? fitPadding.top : null,
          });
          const delta = selectedPinPanDelta({
            pinY,
            mapHeight: mapRect.height,
            sheetTop: mapRect.height - sheet.offsetHeight,
            headerBottom,
            pinHeight: SELECTED_PIN_HEIGHT,
          });
          if (Math.abs(delta) >= 1) {
            markProgrammaticMove();
            map.panBy(0, Math.round(delta));
          }
          return;
        }
      }
    }

    // Existing behaviour: only recentre when the pin is actually off-screen.
    const bounds = map.getBounds();
    if (bounds && !bounds.contains(position)) {
      markProgrammaticMove();
      map.panTo(position);
    }
    // Re-run when the camera centre changes (e.g. a deep-linked slot centred on arrival),
    // so the sheet-aware pan can place the pin in the band after the recentre.
  }, [selectedId, ready, fitPadding, center[0], center[1]]); // eslint-disable-line react-hooks/exhaustive-deps

  /**
   * Keep the mobile controls fully visible between the floating header card and
   * BottomTabs. The header card's own rect is authoritative (fresh, no 150ms fitPadding
   * debounce lag); fitPadding.top - 16 is the measured fallback, then a static card bottom.
   * BottomTabs is measured directly. Re-measure on card/root/tabs resize, orientation, and
   * sheet open/close. A hidden map pane (List view) clears the placement (CSS fallback).
   */
  useEffect(() => {
    if (!hasLocate) return;
    const root = mapEl.current;
    if (!root) return;

    const measure = () => {
      const el = mapEl.current;
      if (!el) return;
      const rootRect = el.getBoundingClientRect();
      if (rootRect.height <= 0) {
        setControlsPlacement(null);
        return;
      }
      const headerEl = document.querySelector<HTMLElement>(HEADER_CARD_SELECTOR);
      const headerRect = headerEl?.getBoundingClientRect();
      const cardBottom =
        headerRect && headerRect.height > 0
          ? Math.max(0, headerRect.bottom - rootRect.top)
          : fitPadding
            ? Math.max(0, fitPadding.top - 16)
            : FALLBACK_HEADER_BOTTOM;
      const tabsEl = document.querySelector<HTMLElement>(BOTTOM_TABS_SELECTOR);
      const tabsRect = tabsEl?.getBoundingClientRect();
      const tabsTop =
        tabsRect && tabsRect.height > 0 ? tabsRect.top - rootRect.top : rootRect.height + 72;
      const next = placeMapControls({
        mapHeight: rootRect.height,
        cardBottom,
        tabsTop,
      });
      setControlsPlacement((prev) =>
        prev?.top === next?.top && prev?.horizontal === next?.horizontal ? prev : next,
      );
    };

    measure();
    const observers: ResizeObserver[] = [];
    if (typeof ResizeObserver !== "undefined") {
      const observer = new ResizeObserver(measure);
      observer.observe(root);
      const tabsEl = document.querySelector<HTMLElement>(BOTTOM_TABS_SELECTOR);
      if (tabsEl) observer.observe(tabsEl);
      const headerEl = document.querySelector<HTMLElement>(HEADER_CARD_SELECTOR);
      if (headerEl) observer.observe(headerEl);
      observers.push(observer);
    }
    window.addEventListener("resize", measure);
    window.addEventListener("orientationchange", measure);
    return () => {
      for (const observer of observers) observer.disconnect();
      window.removeEventListener("resize", measure);
      window.removeEventListener("orientationchange", measure);
    };
  }, [hasLocate, fitPadding, selectedId]);

  // The map-error copy starts below the floating card on the mobile /map shell: use the
  // measured fit padding (card bottom + 16) and a static fallback before measurement.
  // Desktop and /park stay centered; the overlay scrolls if the content is taller than
  // the space between the card and the bottom of the map.
  const errorTop = loadError
    ? (fitPadding?.top ??
      (typeof window !== "undefined" &&
      scopedShell &&
      window.matchMedia("(max-width: 1023.98px)").matches
        ? ERROR_TOP_FALLBACK
        : undefined))
    : undefined;

  /** Custom mobile zoom: a user gesture, like Google's own +/- (no programmatic suppression). */
  function zoomBy(delta: number) {
    const map = mapRef.current;
    if (!map) return;
    const current = map.getZoom();
    map.setZoom((typeof current === "number" ? current : 14) + delta);
  }

  return (
    <div className="relative w-full h-full min-h-[60vh] lg:min-h-0">
      <div ref={mapEl} className="absolute inset-0" />
      {loadError && (
        <div role="alert" className="absolute inset-0 z-20 overflow-y-auto bg-background/95">
          <div
            className="flex min-h-full flex-col items-center justify-center gap-3 p-6 text-center"
            style={errorTop != null ? { paddingTop: errorTop } : undefined}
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
        </div>
      )}
      {onLocate && !selectedId && (
        <div
          role="group"
          aria-label="Map controls"
          className={`absolute right-3 z-20 flex gap-2 lg:hidden ${
            controlsPlacement ? "" : "bottom-4"
          } ${controlsPlacement?.horizontal ? "flex-row" : "flex-col"}`}
          style={controlsPlacement ? { top: controlsPlacement.top } : undefined}
        >
          <button
            type="button"
            onClick={onLocate}
            aria-label="My location"
            title="My location"
            className={MAP_CONTROL_BUTTON}
          >
            <LocateFixed className="h-4 w-4" aria-hidden />
          </button>
          {ready && !loadError && (
            <>
              <button
                type="button"
                onClick={() => zoomBy(1)}
                aria-label="Zoom in"
                title="Zoom in"
                className={MAP_CONTROL_BUTTON}
              >
                <Plus className="h-4 w-4" aria-hidden />
              </button>
              <button
                type="button"
                onClick={() => zoomBy(-1)}
                aria-label="Zoom out"
                title="Zoom out"
                className={MAP_CONTROL_BUTTON}
              >
                <Minus className="h-4 w-4" aria-hidden />
              </button>
            </>
          )}
        </div>
      )}
      {/*
        Lightweight layers toggle: Google mapTypeId roadmap ↔ satellite, parked just left of
        the A3.1 controls cluster so the 3-button placement guarantees are untouched. Hidden
        while the sheet is open, on desktop, and when the map has not loaded. /park omits
        onLocate, so it never gets this control.
      */}
      {onLocate && !selectedId && ready && !loadError && (
        <div
          role="group"
          aria-label="Map layers"
          className={`absolute z-20 lg:hidden ${layersPlacement ? "" : "bottom-4 right-16"}`}
          style={
            layersPlacement ? { top: layersPlacement.top, right: layersPlacement.right } : undefined
          }
        >
          <button
            type="button"
            onClick={() => setMapType((prev) => (prev === "roadmap" ? "satellite" : "roadmap"))}
            aria-label={
              mapType === "satellite"
                ? "Map layers: Satellite — switch to Roadmap"
                : "Map layers: Roadmap — switch to Satellite"
            }
            title={mapType === "satellite" ? "Switch to roadmap" : "Switch to satellite"}
            className={MAP_CONTROL_BUTTON}
          >
            <Layers className="h-4 w-4" aria-hidden />
          </button>
        </div>
      )}
      {!placeMountRef && (
        <div className="absolute top-3 left-3 right-3 z-30">
          <div ref={placeEl} className="w-full [&_gmp-place-autocomplete]:w-full" />
        </div>
      )}
    </div>
  );
}
