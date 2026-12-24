import { RouteError, RouteNotFound } from "@/components/RouteError";
import { useCallback, useEffect, useRef, useState, lazy, Suspense, useMemo } from "react";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { searchSlotsForWindow } from "@/lib/search.functions";
import type { QuoteReason } from "@/lib/quote";
import { DURATION_LIMITS } from "@/lib/bookings.schema";
import { supabase } from "@/integrations/supabase/client";
import {
  useSlots,
  useMyFavorites,
  useLotOccupancy,
  useProfile,
  useSlotsPrivate,
  type Slot,
} from "@/lib/queries";
import { isMap3DEnabledHere, canUse3D } from "@/lib/map3d-support";
import { cameraPolicy, ownSlotIds } from "@/lib/map3d-camera";
import type { Map3DItem } from "@/components/Map3DDialog";
import { demandFromOccupancy, occupancyPercent, type DemandLevel } from "@/lib/pricing";
import { DemandBadge } from "@/components/PriceBreakdownCard";
import { ClientOnly } from "@/components/ClientOnly";
import { MapSlotSheet } from "@/components/MapSlotSheet";
import {
  MapPin,
  List as ListIcon,
  Filter,
  Heart,
  Navigation2,
  LocateFixed,
  Search,
  Clock,
  ArrowDownWideNarrow,
  Shield,
  Zap,
  type LucideIcon,
} from "lucide-react";
import { priceSliderRange } from "@/lib/google-maps";
import {
  activeFilterCount,
  areaPillEligible,
  chipStates,
  chipsToFilterPatch,
  facetCounts,
  haversineKm,
  isValidDuration,
  matchesFilters,
  sortForMap,
  walkTimeLabel,
  defaultWindowQuery,
  nearestAvailablePoints,
  validateArriveValue,
  windowVerdict,
  SEARCH_RESULT_CAP,
  WINDOW_OUTSIDE_LABEL,
  type LatLng,
  type MapFilters,
  type MapSortMode,
  type QuickChip,
} from "@/lib/map-helpers";
import { AMENITIES, slotAmenities, type AmenityKey } from "@/lib/amenities";
import { SLOT_TYPE_LABELS, type SlotType } from "@/lib/pricing";
import { toast } from "sonner";
import {
  addRecentPlace,
  clearRecentPlaces,
  readRecentPlaces,
  type RecentPlace,
} from "@/lib/recent-places";

const SlotMap = lazy(() => import("@/components/SlotMap"));
const Map3DDialog = lazy(() => import("@/components/Map3DDialog"));

export const Route = createFileRoute("/_authenticated/map")({
  component: MapPage,
  errorComponent: RouteError,
  notFoundComponent: RouteNotFound,
});

const CHENNAI: [number, number] = [13.05, 80.24];

/** The pill stays off until the camera has been still for this long. */
const AREA_PILL_DEBOUNCE_MS = 400;

/** Minimum breathing room above/below a card scrolled into view on the desktop list. */
const LIST_SCROLL_INSET = 20;

/** Header/card resize → re-fit debounce on the mobile map. */
const FIT_PADDING_DEBOUNCE_MS = 150;

const SORT_TABS: { mode: MapSortMode; label: string }[] = [
  { mode: "best", label: "Best match" },
  { mode: "price", label: "Cheapest" },
  { mode: "distance", label: "Closest" },
];

/**
 * Quick-filter chips. Every chip maps onto the existing filter/sort state (no separate chip
 * state): Open Now and ★ 4.5+ are extra filter fields, Covered/EV are the panel's own
 * amenity/space-type toggles, and Lowest Price only flips the existing sort mode.
 * "Instant Book" is deliberately absent — there is no instant-book flow, and the Entry
 * pass needs a booking/pass context the map does not load.
 */
const QUICK_CHIPS: {
  id: QuickChip;
  label: string;
  icon?: LucideIcon;
  /** Active styling; inactive chips share the muted pill treatment. */
  activeClass: string;
}[] = [
  {
    id: "openNow",
    label: "Open Now",
    icon: Clock,
    activeClass: "bg-success text-success-foreground",
  },
  {
    id: "lowestPrice",
    label: "Lowest Price",
    icon: ArrowDownWideNarrow,
    activeClass: "bg-primary text-primary-foreground",
  },
  {
    id: "covered",
    label: "Covered",
    icon: Shield,
    activeClass: "bg-primary text-primary-foreground",
  },
  {
    id: "ev",
    label: "EV Charging",
    icon: Zap,
    activeClass: "bg-primary text-primary-foreground",
  },
  {
    id: "rating45",
    label: "★ 4.5+",
    activeClass: "bg-primary text-primary-foreground",
  },
];

const REASON_TEXT: Record<QuoteReason, string | null> = {
  ok: null,
  booked: "Booked at that time",
  closed: "Closed at that time",
  unavailable: "Not available",
  past: "Start time has passed",
};
const UNIT_LABEL = { hourly: "hours", daily: "days", monthly: "months" } as const;
const localInput = (ms: number) =>
  new Date(ms - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 16);

type WindowQuery = {
  startTime: string;
  duration: number;
  rateType: "hourly" | "daily" | "monthly";
  lat: number;
  lng: number;
};

function MapPage() {
  const { data: allSlots = [] } = useSlots();
  // Hosts can hide a listing with is_available=false; the map must not show it as open
  // (the public /park list already excludes those rows server-side). Filtering happens here
  // so the shared useSlots query stays untouched.
  const slots = useMemo(() => allSlots.filter((s) => s.is_available !== false), [allSlots]);
  const { data: favorites = [] } = useMyFavorites();
  const { data: lots = {} } = useLotOccupancy();

  const demandFor = (s: Slot): DemandLevel | undefined => {
    const lot = s.lot_id ? lots[s.lot_id] : undefined;
    if (!lot || !lot.total_slots) return undefined;
    return demandFromOccupancy(occupancyPercent(lot.occupied_slots, lot.total_slots)).level;
  };
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [view, setView] = useState<"map" | "list">("map");
  const [origin, setOrigin] = useState<[number, number]>(CHENNAI);
  const [located, setLocated] = useState(false);
  const [locNotice, setLocNotice] = useState<string | null>(null);
  const [destination, setDestination] = useState<{
    lat: number;
    lng: number;
    label: string;
  } | null>(null);
  // Recent picks live in localStorage, so they are read after mount: reading during
  // render would diverge between SSR and the browser and warn on hydration.
  const [recents, setRecents] = useState<RecentPlace[]>([]);
  useEffect(() => {
    setRecents(readRecentPlaces());
  }, []);
  // Camera is deliberately separate from `origin`: a late GPS fix moves the anchor for
  // search but must not yank a map the driver has already panned or aimed at a destination.
  const [cameraCenter, setCameraCenter] = useState<[number, number]>(CHENNAI);
  const [accuracyMeters, setAccuracyMeters] = useState<number | null>(null);
  const [fitRequest, setFitRequest] = useState<{
    id: string;
    anchor: LatLng;
    points: LatLng[];
  } | null>(null);
  const firstFixRef = useRef(false);
  const searchStartedAtRef = useRef(0);
  const pannedSinceSearchRef = useRef(false);
  const lastFittedWindowRef = useRef<string | null>(null);
  const headerCardRef = useRef<HTMLDivElement | null>(null);
  const mapPaneRef = useRef<HTMLDivElement | null>(null);
  // Measured fit padding for the mobile forced-dark shell (null on desktop / before the
  // first measurement; SlotMap falls back to its defaults and defers mobile fits).
  const [fitPadding, setFitPadding] = useState<{ top: number; bottom: number } | null>(null);
  const suppressRateResetRef = useRef(false);
  const [vehicle, setVehicle] = useState<"all" | "car" | "bike" | "both">("all");
  const [rate, setRate] = useState<"hourly" | "daily" | "monthly">("hourly");
  // null = no limit chosen yet → the slider sits at the max, hiding nothing.
  const [maxPriceChoice, setMaxPriceChoice] = useState<number | null>(null);
  const [amenities, setAmenities] = useState<Set<AmenityKey>>(new Set());
  const [slotTypes, setSlotTypes] = useState<Set<SlotType>>(new Set());
  // Quick-chip-only filters; Covered/EV and Lowest Price use the existing state above.
  const [openNow, setOpenNow] = useState(false);
  const [minRating, setMinRating] = useState<number | null>(null);
  const [showFilters, setShowFilters] = useState(false);
  const [sortMode, setSortMode] = useState<MapSortMode>("best");
  const [selectedSlotId, setSelectedSlotId] = useState<string | null>(null);

  // Camera and the "search this area" gate. The pill only appears after a real user
  // pan/zoom: pillBaseline is the post-fit camera centre (or the search anchor until a fit
  // settles), and userMovedSinceFit stops the programmatic fit from ever counting as a pan.
  const [viewport, setViewport] = useState<LatLng | null>(null);
  const [pillBaseline, setPillBaseline] = useState<LatLng | null>(null);
  const [userMovedSinceFit, setUserMovedSinceFit] = useState(false);
  const [showAreaPill, setShowAreaPill] = useState(false);

  // "When?" time-window search.
  const [arrive, setArrive] = useState(() => localInput(Date.now() + 15 * 60000));
  const [length, setLength] = useState(2);
  const [win, setWin] = useState<WindowQuery | null>(null);
  const lim = DURATION_LIMITS[rate];
  // Rounded-step comparison; the old `Number.isInteger(x + 1e-9)` was false for every
  // valid value, which permanently disabled Search and showed the "Length must be…" hint.
  const lengthOk = isValidDuration(length, lim);
  const arriveCheck = validateArriveValue(arrive);
  const runSearch = useServerFn(searchSlotsForWindow);
  const search = useQuery({
    queryKey: ["window-search", win],
    enabled: !!win,
    queryFn: () => runSearch({ data: win! }),
    staleTime: 60_000,
    retry: false,
  });
  // A new rate type invalidates the window (lengths mean different units). A destination
  // pick that starts a default hourly window sets the flag first so it is not cleared here.
  useEffect(() => {
    if (suppressRateResetRef.current) {
      suppressRateResetRef.current = false;
      return;
    }
    setWin(null);
    setLength(rate === "hourly" ? 2 : 1);
  }, [rate]);
  const results = useMemo(
    () => new Map((search.data ?? []).map((r) => [r.slotId, r])),
    [search.data],
  );
  const windowActive = !!win && search.isSuccess;

  /**
   * Window availability and totals are only ever what searchSlotsForWindow returned for
   * this window — the map never computes a price or an availability verdict itself
   * (AGENTS.md: quotes come from quoteFromData/quoteWindow). A slot the search did not
   * return keeps an unknown verdict instead of being relabelled "unavailable".
   */
  const windowPrices = useMemo(() => {
    if (!windowActive) return undefined;
    return new Map(
      slots.map((s) => {
        const r = results.get(s.id);
        return [
          s.id,
          r
            ? { total: r.totalPrice, available: r.available, reasonText: REASON_TEXT[r.reason] }
            : { total: null, available: null, reasonText: WINDOW_OUTSIDE_LABEL },
        ] as const;
      }),
    );
  }, [windowActive, slots, results]);

  const favSet = useMemo(() => new Set(favorites.map((f) => f.slot_id)), [favorites]);

  const anchor = useMemo<[number, number]>(
    () => (destination ? [destination.lat, destination.lng] : origin),
    [destination, origin],
  );

  /** The price the driver actually sees on a pin: the window total, or the listed rate. */
  const priceOf = useCallback(
    (s: Slot): number | null => {
      if (windowActive) {
        const r = results.get(s.id);
        // Not in this area's results → unknown, which is never treated as expensive.
        return r ? r.totalPrice : null;
      }
      const value = Number((s as unknown as Record<string, number>)[`${rate}_rate`]);
      return Number.isFinite(value) ? value : null;
    },
    [windowActive, results, rate],
  );

  // Window totals are much larger than an hourly rate, so the slider follows whichever
  // price is on the pins. With no window this is exactly the old listed-rate range.
  const range = useMemo(() => {
    if (windowActive && results.size > 0) {
      const totals = [...results.values()].map((r) => ({
        hourly_rate: r.totalPrice,
        daily_rate: r.totalPrice,
        monthly_rate: r.totalPrice,
      }));
      return priceSliderRange(totals, "hourly");
    }
    return priceSliderRange(slots, rate);
  }, [windowActive, results, slots, rate]);
  const maxPrice = maxPriceChoice ?? range.max;
  // A new rate type or a new window changes what "price" means: start from the new max.
  useEffect(() => setMaxPriceChoice(null), [rate]);
  useEffect(() => setMaxPriceChoice(null), [win]);

  const filters: MapFilters = useMemo(
    () => ({
      vehicle,
      rate,
      amenities: [...amenities],
      slotTypes: [...slotTypes],
      maxPrice,
      openNow,
      minRating,
    }),
    [vehicle, rate, amenities, slotTypes, maxPrice, openNow, minRating],
  );

  // Open Now follows the same verdict the map uses: window availability when a search is
  // active (outside results are unknown, not open), the host flag otherwise.
  const filterContext = useMemo(
    () => ({
      windowActive,
      availableOf: (s: Slot) => results.get(s.id)?.available ?? null,
    }),
    [windowActive, results],
  );

  const filtered = useMemo(
    () => slots.filter((s) => matchesFilters(s, filters, priceOf, undefined, filterContext)),
    [slots, filters, priceOf, filterContext],
  );

  // Counts for the filter labels ("CCTV (12)"); they follow every other active filter,
  // including Open Now and ★ 4.5+.
  const counts = useMemo(
    () =>
      facetCounts(
        slots,
        filters,
        priceOf,
        {
          amenityKeys: AMENITIES.map((a) => a.key),
          slotTypeKeys: Object.keys(SLOT_TYPE_LABELS),
          rateKeys: ["hourly", "daily", "monthly"],
        },
        filterContext,
      ),
    [slots, filters, priceOf, filterContext],
  );

  const sorted = useMemo(() => {
    const rateKey = `${rate}_rate` as const;
    const items = filtered.map((s) => {
      const r = results.get(s.id);
      const verdict = windowVerdict(r, windowActive);
      return {
        s,
        available: verdict ? verdict === "available" : true,
        outside: verdict === "outside",
        distance: haversineKm({ lat: anchor[0], lng: anchor[1] }, { lat: s.lat, lng: s.lng }),
        price: windowActive ? (r ? r.totalPrice : null) : Number(s[rateKey]),
        rating: Number(s.rating) || 0,
      };
    });
    return sortForMap(items, sortMode).map((i) => i.s);
  }, [filtered, anchor, results, windowActive, sortMode, rate]);
  // One selected space drives the bottom sheet; it is derived from the same sorted list the
  // pins use, so a sheet can never show something the map is not displaying.
  const selectedSlot = useMemo(
    () => sorted.find((s) => s.id === selectedSlotId) ?? null,
    [sorted, selectedSlotId],
  );
  // While the mobile bottom sheet is open, the floating header card shrinks to its context
  // rows (title + destination summary) so the sheet clears the card; desktop keeps the
  // full header via the lg: overrides, and closing the sheet restores everything.
  const compactCard = selectedSlot !== null;

  // Leaving the map (List view) dismisses the sheet instead of resurrecting it later.
  useEffect(() => {
    if (view !== "map") setSelectedSlotId(null);
  }, [view]);

  // A quick chip (or any filter/search) that hides the selected pin also dismisses its
  // selection, so clearing the filter later cannot pop a stale sheet back open.
  useEffect(() => {
    if (selectedSlotId && !sorted.some((s) => s.id === selectedSlotId)) {
      setSelectedSlotId(null);
    }
  }, [sorted, selectedSlotId]);

  const openCount = windowActive
    ? sorted.filter((s) => results.get(s.id)?.available).length
    : sorted.filter((s) => s.status === "open" && s.is_available !== false).length;
  const outsideCount = windowActive ? sorted.filter((s) => !results.get(s.id)).length : 0;

  // Chips read the same state as the panel: Covered = "covered" amenity, EV = "ev" space
  // type, Lowest Price = sortMode "price", Open Now / ★ 4.5+ = the two chip-only fields.
  const chipStateInput = {
    openNow,
    amenities: [...amenities],
    slotTypes: [...slotTypes],
    minRating,
    sortMode,
  };
  const chipPressed = chipStates(chipStateInput);
  // Badge = active filter items; rate (price/display mode) and sort are excluded.
  const filterCount = activeFilterCount({
    vehicle,
    amenities: chipStateInput.amenities,
    slotTypes: chipStateInput.slotTypes,
    openNow,
    minRating,
    maxPriceActive: maxPriceChoice !== null,
  });
  const hasActiveFilters = filterCount > 0;

  function clearFilters() {
    setVehicle("all");
    setAmenities(new Set());
    setSlotTypes(new Set());
    setMaxPriceChoice(null);
    setOpenNow(false);
    setMinRating(null);
  }

  /** Toggle one quick chip by patching the existing filter/sort state. */
  function toggleChip(chip: QuickChip) {
    const patch = chipsToFilterPatch(chip, chipStateInput);
    if (patch.openNow !== undefined) setOpenNow(patch.openNow);
    if (patch.sortMode !== undefined) setSortMode(patch.sortMode);
    if (patch.minRating !== undefined) setMinRating(patch.minRating);
    if (patch.amenities) setAmenities(new Set(patch.amenities as AmenityKey[]));
    if (patch.slotTypes) setSlotTypes(new Set(patch.slotTypes as SlotType[]));
  }

  // The server caps the window search; anything past the cap is off the list, not closed.
  const truncated = (search.data?.length ?? 0) === SEARCH_RESULT_CAP;

  function locate(userAsked: boolean) {
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      if (userAsked) {
        setLocNotice("Location isn't available on this device.");
        toast.error("Location isn't available on this device.");
      }
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const lat = pos.coords.latitude;
        const lng = pos.coords.longitude;
        setOrigin([lat, lng]);
        setLocated(true);
        setLocNotice(null);
        setAccuracyMeters(Number.isFinite(pos.coords.accuracy) ? pos.coords.accuracy : null);
        // Recentre only on the first fix or an explicit "My location". A late fix must not
        // move a map the driver has panned or aimed at a destination.
        if (!firstFixRef.current || userAsked) {
          firstFixRef.current = true;
          setCameraCenter([lat, lng]);
        }
        if (userAsked) clearDestination([lat, lng]);
      },
      (err) => {
        const denied = err.code === err.PERMISSION_DENIED;
        const message = denied
          ? "Location permission is off. Allow it in your browser settings to see spaces near you."
          : "Couldn't get your location. Showing Chennai.";
        if (userAsked || denied) setLocNotice(message);
        // The message now lives in the filter panel, so an explicit tap still needs an
        // immediate answer even when the panel is closed.
        if (userAsked) toast.error(message);
      },
      { timeout: 8000 },
    );
  }

  useEffect(() => {
    locate(false);
  }, []);

  useEffect(() => {
    const channel = supabase
      .channel("slots-changes")
      .on("postgres_changes", { event: "*", schema: "public", table: "slots" }, () =>
        qc.invalidateQueries({ queryKey: ["slots"] }),
      )
      .subscribe();
    return () => {
      supabase.removeChannel(channel);
    };
  }, [qc]);

  /**
   * One explicit search starting point. Only user actions call this: a pan can never spend
   * the per-user search rate limit, and every call resets the "panned since" flag used by
   * the one-shot fit.
   */
  function beginSearch(next: WindowQuery) {
    searchStartedAtRef.current = Date.now();
    pannedSinceSearchRef.current = false;
    // Anchor as a provisional baseline; the fit's own idle replaces it with the fitted
    // camera centre (and a fit withheld by a pan keeps this anchor fallback).
    setPillBaseline({ lat: next.lat, lng: next.lng });
    setUserMovedSinceFit(false);
    setShowAreaPill(false);
    setWin(next);
  }

  /** Clearing is a real anchor change when a window exists, so it re-searches once.
   *  `point` lets "My location" pass the fresh fix instead of yesterday's origin state. */
  function clearDestination(point?: [number, number]) {
    if (!destination) return;
    setDestination(null);
    const next = point ?? origin;
    if (win) beginSearch({ ...win, lat: next[0], lng: next[1] });
  }

  /** Pick or clear: update the anchor, then issue exactly one search. */
  function handleDestinationChange(pick: { lat: number; lng: number; label: string }) {
    setDestination(pick);
    // Everyone who picks a destination gets it remembered, whether by typing or by
    // tapping a chip; the two paths are deliberately the same function.
    setRecents(addRecentPlace(pick));
    if (win) {
      beginSearch({ ...win, lat: pick.lat, lng: pick.lng });
      return;
    }
    if (rate !== "hourly") {
      // The default window is hourly; suppress the rate-reset effect that would clear it.
      suppressRateResetRef.current = true;
      setRate("hourly");
      setLength(2);
      setArrive(localInput(Date.now() + 15 * 60000));
    }
    beginSearch(defaultWindowQuery({ lat: pick.lat, lng: pick.lng }));
  }

  function submitWindow() {
    if (!arriveCheck.ok || !lengthOk) return;
    beginSearch({
      startTime: new Date(Date.parse(arrive)).toISOString(),
      duration: length,
      rateType: rate,
      lat: anchor[0],
      lng: anchor[1],
    });
  }

  /**
   * One click, one search. A typed destination remains the anchor, and the viewport only
   * supplies lat/lng when there is no destination — the parameters of the existing
   * searchSlotsForWindow call (startTime, duration, rateType, lat, lng) are reused as-is,
   * so the per-user search rate limit is never hit by panning.
   */
  function searchThisArea() {
    if (!win || search.isFetching) return;
    const point = viewport ?? { lat: anchor[0], lng: anchor[1] };
    setPillBaseline(point);
    setUserMovedSinceFit(false);
    setShowAreaPill(false);
    if (destination) {
      // Destination stays the anchor: same parameters, one explicit re-request.
      void search.refetch();
      return;
    }
    if (point.lat === win.lat && point.lng === win.lng) void search.refetch();
    else setWin({ ...win, lat: point.lat, lng: point.lng });
  }

  // Debounce the offer: only a camera the driver actually moved (never the programmatic
  // fit) that stayed put for a moment counts as a pan.
  useEffect(() => {
    if (
      !areaPillEligible({
        windowActive,
        fetching: search.isFetching,
        userMovedSinceFit,
        viewport,
        baseline: pillBaseline,
      })
    ) {
      setShowAreaPill(false);
      return;
    }
    const timer = setTimeout(() => setShowAreaPill(true), AREA_PILL_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [windowActive, search.isFetching, userMovedSinceFit, viewport, pillBaseline]);

  const handleViewportChange = useCallback((next: LatLng) => setViewport(next), []);
  const handleFitSettled = useCallback((next: LatLng) => {
    // The fit moved the camera programmatically: that centre becomes the new baseline,
    // and only a real gesture after this point may offer "Search this area".
    setUserMovedSinceFit(false);
    setPillBaseline(next);
    setViewport(next);
    setShowAreaPill(false);
  }, []);
  const handleUserGesture = useCallback(() => {
    if (Date.now() >= searchStartedAtRef.current) pannedSinceSearchRef.current = true;
    setUserMovedSinceFit(true);
  }, []);

  // Fit once per window search, after its results land. The key includes the view so a
  // search started in List view re-frames the pins when the map becomes visible again; a
  // refetch keeps the same key and a pan during the fetch still withholds the fit.
  useEffect(() => {
    if (!win || !search.isSuccess) return;
    const key = `${win.startTime}|${win.duration}|${win.rateType}|${win.lat}|${win.lng}|${view}`;
    if (lastFittedWindowRef.current === key) return;
    lastFittedWindowRef.current = key;
    if (pannedSinceSearchRef.current) return;
    const candidates = slots.map((s) => ({
      id: s.id,
      lat: s.lat,
      lng: s.lng,
      available: results.get(s.id)?.available === true,
    }));
    const nearest = nearestAvailablePoints({ lat: win.lat, lng: win.lng }, candidates, 8);
    setFitRequest({
      id: key,
      anchor: { lat: win.lat, lng: win.lng },
      points: nearest.map(({ lat, lng }) => ({ lat, lng })),
    });
  }, [win, search.isSuccess, search.data, slots, results, view]);

  /**
   * Measure the mobile fit padding from the real DOM: the floating header card's bottom
   * relative to the map pane, and BottomTabs' height. Re-measure (150ms debounce) when the
   * card, map pane or BottomTabs resize, on orientation/resize, and when the view changes.
   * Desktop sets null (SlotMap keeps its 80/80 fallback). While the bottom sheet is open
   * measurements are skipped so selecting a pin never moves the camera behind the sheet;
   * the effect re-runs on close and re-measures.
   */
  useEffect(() => {
    if (typeof window === "undefined") return;
    const mobileQuery = window.matchMedia("(max-width: 1023.98px)");

    const measure = () => {
      if (!mobileQuery.matches) {
        setFitPadding(null);
        return;
      }
      if (view !== "map" || selectedSlotId) return;
      const header = headerCardRef.current;
      const pane = mapPaneRef.current;
      if (!header || !pane) return;
      const headerRect = header.getBoundingClientRect();
      const paneRect = pane.getBoundingClientRect();
      if (paneRect.height <= 0) return;
      const tabs = document.querySelector<HTMLElement>('nav[aria-label="Main"]');
      const tabsHeight = tabs ? tabs.getBoundingClientRect().height : 0;
      const next = {
        top: Math.max(80, Math.ceil(headerRect.bottom - paneRect.top + 16)),
        bottom: Math.max(96, Math.ceil(tabsHeight + 16)),
      };
      setFitPadding((prev) =>
        prev && prev.top === next.top && prev.bottom === next.bottom ? prev : next,
      );
    };

    let timer: number | undefined;
    const schedule = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(measure, FIT_PADDING_DEBOUNCE_MS);
    };

    // Let the layout settle (e.g. map pane just unhidden after a List→Map switch) first.
    const frame = requestAnimationFrame(() => measure());
    const observers: ResizeObserver[] = [];
    const observe = (element: Element | null) => {
      if (!element || typeof ResizeObserver === "undefined") return;
      const observer = new ResizeObserver(schedule);
      observer.observe(element);
      observers.push(observer);
    };
    observe(headerCardRef.current);
    observe(mapPaneRef.current);
    observe(document.querySelector<HTMLElement>('nav[aria-label="Main"]'));
    window.addEventListener("resize", schedule);
    window.addEventListener("orientationchange", schedule);
    const onMediaChange = () => {
      if (!mobileQuery.matches) setFitPadding(null);
      else schedule();
    };
    mobileQuery.addEventListener("change", onMediaChange);

    return () => {
      cancelAnimationFrame(frame);
      window.clearTimeout(timer);
      for (const observer of observers) observer.disconnect();
      window.removeEventListener("resize", schedule);
      window.removeEventListener("orientationchange", schedule);
      mobileQuery.removeEventListener("change", onMediaChange);
    };
  }, [view, selectedSlotId]);

  // Desktop pins drive the side list; the card refs are only registered there because the
  // list column exists at lg. On mobile the sheet is the only surface.
  const listRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  const listScrollRef = useRef<HTMLDivElement | null>(null);
  /**
   * Bring the selected pin's card into view on desktop without touching the page/header.
   * Scrolling only the list (with an inset) avoids the old `scrollIntoView`, which aligned
   * a card flush to the list edge (cutting it off at the top) and could move ancestors;
   * selecting the first card simply returns the list to its top.
   */
  const selectSlot = useCallback(
    (id: string) => {
      // Never leave the filter panel covering the open sheet (the header card sits above it).
      setShowFilters(false);
      setSelectedSlotId(id);
      if (typeof window === "undefined" || !window.matchMedia("(min-width: 64rem)").matches) {
        return;
      }
      const list = listScrollRef.current;
      const card = listRefs.current.get(id);
      if (!list || !card) return;
      if (sorted[0]?.id === id) {
        list.scrollTo({ top: 0, behavior: "smooth" });
        return;
      }
      const listRect = list.getBoundingClientRect();
      const cardRect = card.getBoundingClientRect();
      if (cardRect.top < listRect.top + LIST_SCROLL_INSET) {
        list.scrollTo({
          top: Math.max(0, list.scrollTop + (cardRect.top - listRect.top) - LIST_SCROLL_INSET),
          behavior: "smooth",
        });
      } else if (cardRect.bottom > listRect.bottom - LIST_SCROLL_INSET) {
        list.scrollTo({
          top: list.scrollTop + (cardRect.bottom - listRect.bottom) + LIST_SCROLL_INSET,
          behavior: "smooth",
        });
      }
    },
    [sorted],
  );

  // 3D (flagged). Locked policy for every slot except the caller's own; exact data is
  // requested only for own slots — never for other users' slots.
  const [open3D, setOpen3D] = useState(false);
  const [can3D, setCan3D] = useState(false);
  useEffect(() => setCan3D(isMap3DEnabledHere() && canUse3D()), []);
  const show3DToggle = can3D;
  const { data: profile } = useProfile();
  const myIds = useMemo(
    () => (show3DToggle ? ownSlotIds(slots, profile?.user_id) : []),
    [show3DToggle, slots, profile?.user_id],
  );
  const { data: ownPrivate } = useSlotsPrivate(myIds);
  const items3D = useMemo<Map3DItem[]>(() => {
    if (!open3D) return [];
    return sorted.slice(0, 20).map((s) => {
      const own = myIds.includes(s.id)
        ? (ownPrivate?.[s.id] as { lat?: number; lng?: number } | undefined)
        : undefined;
      const exact =
        own && typeof own.lat === "number" && typeof own.lng === "number"
          ? { lat: own.lat, lng: own.lng }
          : null;
      return {
        id: s.id,
        name: s.name,
        approxArea: s.approx_area,
        rateLabel: `₹${s[`${rate}_rate`]}/${rate === "hourly" ? "hr" : rate === "daily" ? "day" : "month"}`,
        policy: cameraPolicy({ approx: { lat: s.lat, lng: s.lng }, exact, unlocked: !!exact }),
      };
    });
  }, [open3D, sorted, myIds, ownPrivate, rate]);
  function start3D() {
    if (!canUse3D()) return toast.error("3D isn't available on this device. Showing the 2D map.");
    if (sorted.length === 0) return toast.error("No spaces to show in 3D.");
    setOpen3D(true);
  }

  function openSlot(id: string) {
    navigate({
      to: "/slot/$id",
      params: { id },
      search: win ? { start: win.startTime, length: win.duration, rate: win.rateType } : {},
    });
  }

  async function toggleFav(slotId: string) {
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) return;
    const existing = favorites.find((f) => f.slot_id === slotId);
    if (existing) {
      const { error } = await supabase.from("favorites").delete().eq("id", existing.id);
      if (error) toast.error(error.message);
    } else {
      const { error } = await supabase
        .from("favorites")
        .insert({ driver_id: user.id, slot_id: slotId });
      if (error) toast.error(error.message);
      else toast.success("Saved");
    }
    qc.invalidateQueries({ queryKey: ["my-favorites"] });
  }

  const walkFor = (s: Slot) =>
    walkTimeLabel(
      haversineKm({ lat: anchor[0], lng: anchor[1] }, { lat: s.lat, lng: s.lng }) * 1000,
      destination?.label ?? null,
    );

  /** Sheet price: the window total when there is one, otherwise the listed rate. */
  const priceFor = (s: Slot) => {
    const total = windowPrices?.get(s.id)?.total;
    if (total != null) return `₹${total} total`;
    const unit = rate === "hourly" ? "hr" : rate === "daily" ? "day" : "month";
    return `₹${s[`${rate}_rate`]}/${unit}`;
  };

  /**
   * Sheet status follows the same honesty rule as the OPEN pill: a window verdict when a
   * search is active (keeping the "Free for your time" wording), otherwise the host's
   * explicit open flag (status='open' AND is_available, never status alone).
   */
  const selectedWindow = selectedSlot && windowActive ? windowPrices?.get(selectedSlot.id) : null;
  const selectedHostOpen = selectedSlot
    ? selectedSlot.status === "open" && selectedSlot.is_available !== false
    : false;
  const selectedStatus = !selectedSlot
    ? null
    : windowActive
      ? selectedWindow?.available
        ? "Free for your time"
        : (selectedWindow?.reasonText ?? null)
      : selectedHostOpen
        ? "Open"
        : null;

  /**
   * One button, rendered on the map canvas: bottom-centre above BottomTabs on mobile
   * (hidden while the sheet is open) and top-left below the destination field on desktop.
   * Exactly one copy is visible per viewport.
   */
  const areaPill = (
    <button
      onClick={searchThisArea}
      disabled={search.isFetching}
      className="flex min-h-11 items-center gap-1.5 rounded-full bg-primary px-4 text-xs font-bold text-primary-foreground shadow-lg disabled:opacity-60"
    >
      <Search className="w-3.5 h-3.5" />
      {search.isFetching ? "Searching…" : "Search this area"}
    </button>
  );

  /**
   * One chips row rendered twice with responsive wrappers: inside the floating card on
   * mobile and as a strip below the header band on desktop, so exactly one row is visible
   * per viewport. Single scrollable row keeps the mobile card compact; hidden scrollbar.
   */
  const chipsRow = (
    <div
      role="group"
      aria-label="Quick filters"
      className="-mx-1 flex gap-1.5 overflow-x-auto px-1 pb-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
    >
      {QUICK_CHIPS.map((chip) => {
        const pressed = chipPressed[chip.id];
        const Icon = chip.icon;
        return (
          <button
            key={chip.id}
            type="button"
            onClick={() => toggleChip(chip.id)}
            aria-pressed={pressed}
            title={
              chip.id === "openNow"
                ? windowActive
                  ? "Available for your chosen time"
                  : "Open according to the host"
                : undefined
            }
            className={`inline-flex min-h-9 shrink-0 items-center gap-1 whitespace-nowrap rounded-full px-3 text-xs font-semibold transition-colors ${
              pressed ? chip.activeClass : "bg-muted text-muted-foreground hover:bg-muted/70"
            }`}
          >
            {Icon && <Icon className="w-3.5 h-3.5" aria-hidden />}
            {chip.label}
          </button>
        );
      })}
    </div>
  );

  return (
    <div
      className="dark relative flex min-h-[calc(100dvh-5rem)] flex-col bg-background text-foreground lg:h-dvh lg:min-h-0"
      style={{ colorScheme: "dark" }}
    >
      <p role="status" aria-live="polite" className="sr-only" data-testid="map-status">
        {destination ? `Destination: ${destination.label}.` : "No destination selected."}{" "}
        {windowActive
          ? `${openCount} of ${sorted.length} spaces available for your time.`
          : `${sorted.length} spaces shown.`}
        {windowActive && outsideCount > 0
          ? ` ${outsideCount} ${outsideCount === 1 ? "space" : "spaces"} ${WINDOW_OUTSIDE_LABEL.toLowerCase()}.`
          : ""}
      </p>
      {/*
        One header for both views: a floating dark-glass search/filter card over the map on
        mobile (map view), a normal-flow card above the list (list view), and a full-width
        dark band above the split at lg. It stays a single DOM instance so every control
        (`When? Arrive`, `Length`, `Search`, `Filter`, `List`, …) exists once; `My location`
        also lives in the mobile map controls, with the header copy hidden in Map view so
        exactly one is visible per viewport/view.
      */}
      <div
        ref={headerCardRef}
        data-map-header-card="true"
        className={`${
          view === "map"
            ? "absolute inset-x-3 top-[5rem] z-30 lg:static lg:inset-auto lg:z-auto"
            : "relative z-10 mx-3 mt-3 lg:static lg:mx-0 lg:mt-0 lg:z-auto"
        } rounded-2xl border border-border/60 bg-card/95 p-3 text-foreground shadow-2xl backdrop-blur-xl lg:rounded-none lg:border-x-0 lg:border-t-0 lg:border-b lg:border-border/60 lg:bg-[var(--surface-dark)] lg:px-6 lg:pb-3 lg:pt-3 lg:shadow-none lg:backdrop-blur-none`}
      >
        <div className="min-w-0">
          <div className="max-w-[60vw] truncate text-[10px] font-semibold uppercase leading-none tracking-[0.12em] text-muted-foreground">
            {destination
              ? `Near ${destination.label}`
              : located
                ? "Near you"
                : "Showing Chennai (location off)"}
          </div>
          <div className="mt-1 flex min-w-0 flex-wrap items-baseline gap-x-1.5">
            <h1 className="text-lg font-black leading-tight lg:text-xl">Find parking</h1>
            <span className="text-[11px] font-bold text-primary lg:text-xs">
              · {openCount} {windowActive ? "free then" : "open"}
            </span>
          </div>
        </div>

        {destination && (
          <div className="mt-2 flex items-center justify-between gap-2 rounded-xl border border-border/60 bg-muted px-3 py-1.5 text-xs">
            <div className="flex items-center gap-2 min-w-0">
              <Navigation2 className="w-3.5 h-3.5 text-primary shrink-0" />
              <span className="truncate">
                Near <span className="font-bold">{destination.label}</span>
              </span>
            </div>
            <button
              onClick={() => {
                // Dismiss the sheet first so the re-search fit runs with the full-card
                // measurement and the full header returns.
                setSelectedSlotId(null);
                clearDestination();
              }}
              aria-label="Clear destination"
              className="min-h-9 px-2 text-muted-foreground font-semibold"
            >
              Clear
            </button>
          </div>
        )}

        {!destination && recents.length > 0 && (
          <div
            className={`${compactCard ? "hidden lg:flex" : "flex"} mt-2 flex-wrap items-center gap-1.5 text-xs`}
          >
            <span className="text-muted-foreground font-semibold text-[10px] uppercase tracking-wider">
              Recent
            </span>
            {recents.map((place) => (
              <button
                key={`${place.lat},${place.lng}`}
                type="button"
                onClick={() =>
                  handleDestinationChange({ lat: place.lat, lng: place.lng, label: place.label })
                }
                aria-label={`Recent: ${place.label}`}
                className="min-h-9 max-w-[11rem] truncate rounded-full bg-muted px-3 py-1.5 font-semibold"
              >
                {place.label}
              </button>
            ))}
            <button
              type="button"
              onClick={() => {
                clearRecentPlaces();
                setRecents([]);
              }}
              aria-label="Clear recent destinations"
              className="min-h-9 px-2 font-semibold text-muted-foreground"
            >
              Clear recent
            </button>
          </div>
        )}

        <div
          className={
            compactCard
              ? "hidden lg:mt-2.5 lg:flex lg:items-end lg:gap-3"
              : "mt-2.5 lg:flex lg:items-end lg:gap-3"
          }
        >
          <div className="min-w-0 lg:flex-1">
            <form
              className="flex flex-wrap items-end gap-1.5 text-xs lg:gap-2"
              aria-label="When do you need parking?"
              onSubmit={(e) => {
                e.preventDefault();
                submitWindow();
              }}
            >
              <label className="w-full lg:w-64 lg:flex-none">
                <span className="mb-0.5 block whitespace-nowrap text-[9px] font-semibold uppercase leading-none text-muted-foreground lg:text-[10px]">
                  When? Arrive
                </span>
                <input
                  type="datetime-local"
                  value={arrive}
                  onChange={(e) => setArrive(e.target.value)}
                  className="min-h-11 w-full min-w-0 rounded-xl border border-border/70 bg-muted px-2.5 text-foreground"
                />
              </label>
              <label className="w-24 shrink-0">
                <span className="mb-0.5 block whitespace-nowrap text-[9px] font-semibold uppercase leading-none text-muted-foreground lg:text-[10px]">
                  Length ({UNIT_LABEL[rate]})
                </span>
                <input
                  type="number"
                  min={lim.min}
                  max={lim.max}
                  step={lim.step}
                  value={length}
                  onChange={(e) => setLength(+e.target.value)}
                  aria-invalid={!lengthOk}
                  className="min-h-11 w-full rounded-xl border border-border/70 bg-muted px-2 text-foreground"
                />
              </label>
              <button
                type="submit"
                disabled={!lengthOk || !arriveCheck.ok || search.isFetching}
                aria-busy={search.isFetching}
                className="min-h-11 shrink-0 rounded-full bg-primary px-3.5 font-semibold text-primary-foreground disabled:opacity-60"
              >
                {search.isFetching ? "Searching…" : "Search"}
              </button>
              {win && (
                <button
                  type="button"
                  onClick={() => setWin(null)}
                  className="min-h-11 shrink-0 rounded-full bg-muted px-2.5 font-semibold"
                >
                  Clear
                </button>
              )}
            </form>
            {!lengthOk && (
              <p className="mt-1 text-xs text-muted-foreground">
                Length must be {lim.min}–{lim.max} {UNIT_LABEL[rate]}
                {rate === "hourly" ? " in half-hour steps" : ""}.
              </p>
            )}
            {!arriveCheck.ok && (
              <p className="mt-1 text-xs text-muted-foreground">{arriveCheck.message}</p>
            )}
            {win && search.isError && (
              <div role="alert" className="mt-2 flex items-center gap-2 text-xs">
                <span>{(search.error as Error)?.message || "Search failed."}</span>
                <button
                  onClick={() => search.refetch()}
                  className="min-h-11 px-3 rounded-full bg-muted font-semibold"
                >
                  Retry
                </button>
              </div>
            )}
          </div>

          <div className="mt-2 flex flex-wrap items-center gap-1.5 lg:mt-0 lg:flex-none lg:gap-2">
            <div className="flex min-w-[6.5rem] flex-1 rounded-full bg-muted p-1 lg:hidden">
              <button
                onClick={() => setView("map")}
                className={`flex min-h-9 flex-1 items-center justify-center gap-1 rounded-full px-3 py-1.5 text-xs font-semibold transition ${view === "map" ? "bg-primary text-primary-foreground" : "text-muted-foreground"}`}
              >
                <MapPin className="w-3.5 h-3.5" />
                Map
              </button>
              <button
                onClick={() => setView("list")}
                className={`flex min-h-9 flex-1 items-center justify-center gap-1 rounded-full px-3 py-1.5 text-xs font-semibold transition ${view === "list" ? "bg-primary text-primary-foreground" : "text-muted-foreground"}`}
              >
                <ListIcon className="w-3.5 h-3.5" />
                List
              </button>
            </div>
            <button
              onClick={() => {
                // Opening the panel while a sheet is open would cover it: dismiss the sheet.
                if (!showFilters) setSelectedSlotId(null);
                setShowFilters(!showFilters);
              }}
              aria-expanded={showFilters}
              className={`flex min-h-11 items-center gap-1 rounded-full px-3.5 text-xs font-semibold ${showFilters ? "bg-primary text-primary-foreground" : "bg-muted text-foreground"}`}
            >
              <Filter className="w-3.5 h-3.5" aria-hidden />
              Filter{" "}
              {filterCount > 0 && (
                <span className="inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-accent px-1 text-[10px] font-black leading-none text-accent-foreground">
                  {filterCount}
                </span>
              )}
            </button>
            {/* Mobile Map view uses the right-edge map controls for My location; the
                header copy stays for the mobile List view and desktop (exactly one visible). */}
            <button
              onClick={() => locate(true)}
              aria-label="My location"
              title="My location"
              className={`${view === "map" ? "hidden lg:grid" : "grid"} h-11 w-11 shrink-0 place-items-center rounded-full bg-muted text-foreground`}
            >
              <LocateFixed className="w-4 h-4" aria-hidden />
            </button>
            {show3DToggle && (
              <div
                role="group"
                aria-label="Map view"
                className="flex rounded-full bg-muted p-1 text-xs font-bold text-foreground"
              >
                <button
                  aria-pressed={!open3D}
                  onClick={() => setOpen3D(false)}
                  className={`min-h-11 min-w-11 rounded-full px-3 ${!open3D ? "bg-primary text-primary-foreground" : ""}`}
                >
                  2D
                </button>
                <button
                  aria-pressed={open3D}
                  onClick={start3D}
                  className={`min-h-11 min-w-11 rounded-full px-3 ${open3D ? "bg-primary text-primary-foreground" : ""}`}
                >
                  3D
                </button>
              </div>
            )}
          </div>

          {/* Mobile: chips live inside the floating card, below the controls row. */}
          <div className="mt-2.5 lg:hidden">{chipsRow}</div>
        </div>

        {!compactCard && showFilters && (
          <div
            aria-live="polite"
            className="mt-3 max-h-[55dvh] space-y-3 overflow-y-auto pr-1 text-xs animate-in fade-in slide-in-from-top-2 duration-200 lg:grid lg:max-h-none lg:grid-cols-2 lg:gap-x-8 lg:gap-y-4 lg:space-y-0 lg:overflow-visible lg:pr-0 xl:grid-cols-3"
          >
            {locNotice && (
              <p role="status" className="text-xs text-muted-foreground lg:col-span-full">
                {locNotice}
              </p>
            )}
            <p className="sr-only">
              {sorted.length} spaces match. Sorted by{" "}
              {SORT_TABS.find((t) => t.mode === sortMode)?.label ?? "Best match"}.
            </p>
            <div>
              <div className="text-muted-foreground font-semibold uppercase text-[10px] mb-1.5">
                Vehicle
              </div>
              <div className="flex gap-1.5 flex-wrap">
                {(["all", "car", "bike", "both"] as const).map((v) => (
                  <button
                    key={v}
                    onClick={() => setVehicle(v)}
                    className={`px-3 py-1.5 rounded-full capitalize font-semibold ${vehicle === v ? "bg-primary text-primary-foreground" : "bg-muted"}`}
                  >
                    {v} ({counts.vehicles[v] ?? 0})
                  </button>
                ))}
              </div>
            </div>
            <div>
              <div className="text-muted-foreground font-semibold uppercase text-[10px] mb-1.5">
                Rate
              </div>
              <div className="flex gap-1.5">
                {(["hourly", "daily", "monthly"] as const).map((r) => (
                  <button
                    key={r}
                    onClick={() => setRate(r)}
                    className={`px-3 py-1.5 rounded-full capitalize font-semibold ${rate === r ? "bg-primary text-primary-foreground" : "bg-muted"}`}
                  >
                    {r} ({counts.rates[r] ?? 0})
                  </button>
                ))}
              </div>
            </div>
            <div>
              <div className="text-muted-foreground font-semibold uppercase text-[10px] mb-1.5">
                Space type
              </div>
              <div className="flex gap-1.5 flex-wrap">
                {(Object.keys(SLOT_TYPE_LABELS) as SlotType[]).map((k) => {
                  const on = slotTypes.has(k);
                  return (
                    <button
                      key={k}
                      onClick={() =>
                        setSlotTypes((prev) => {
                          const next = new Set(prev);
                          if (next.has(k)) next.delete(k);
                          else next.add(k);
                          return next;
                        })
                      }
                      className={`px-3 py-1.5 rounded-full font-semibold ${on ? "bg-primary text-primary-foreground" : "bg-muted"}`}
                    >
                      {SLOT_TYPE_LABELS[k]} ({counts.slotTypes[k] ?? 0})
                    </button>
                  );
                })}
              </div>
            </div>
            <div>
              <div className="text-muted-foreground font-semibold uppercase text-[10px] mb-1.5">
                Amenities
              </div>
              <div className="flex gap-1.5 flex-wrap">
                {AMENITIES.map((a) => {
                  const on = amenities.has(a.key);
                  return (
                    <button
                      key={a.key}
                      onClick={() =>
                        setAmenities((prev) => {
                          const next = new Set(prev);
                          if (next.has(a.key)) next.delete(a.key);
                          else next.add(a.key);
                          return next;
                        })
                      }
                      className={`flex items-center gap-1 px-3 py-1.5 rounded-full font-semibold ${on ? "bg-primary text-primary-foreground" : "bg-muted"}`}
                    >
                      <a.icon className="w-3 h-3" />
                      {a.label} ({counts.amenities[a.key] ?? 0})
                    </button>
                  );
                })}
              </div>
            </div>
            <label className="block lg:col-span-full">
              <div className="flex justify-between text-muted-foreground font-semibold uppercase text-[10px] mb-1">
                <span>Max price</span>
                <span className="text-primary">₹{maxPrice}</span>
              </div>
              <input
                type="range"
                aria-label={`Maximum ${rate} price`}
                min={range.min}
                max={range.max}
                step={range.step}
                value={Math.min(maxPrice, range.max)}
                onChange={(e) => setMaxPriceChoice(+e.target.value)}
                className="w-full accent-primary"
              />
            </label>
          </div>
        )}

        {truncated && (
          <p
            role="status"
            className={`${compactCard ? "hidden lg:block " : ""}mt-2.5 rounded-xl border border-border/60 bg-muted px-3 py-2 text-xs font-semibold text-muted-foreground`}
          >
            Showing the nearest {SEARCH_RESULT_CAP} — narrow your search
          </p>
        )}
      </div>

      {/* Desktop: chips are their own strip directly below the header band. */}
      <div className="hidden border-b border-border/60 bg-[var(--surface-dark)] px-6 py-2.5 lg:block">
        {chipsRow}
      </div>

      <div className="contents lg:flex lg:min-h-0 lg:flex-1 lg:flex-row">
        {/*
          No z-index on the map section: it is positioned only so it fills the page behind
          the floating header. Omitting z-0 avoids trapping the fixed 3D dialog in a
          stacking context below the header and bottom tabs.
        */}
        <div
          ref={mapPaneRef}
          className={`${
            view === "map"
              ? "absolute inset-0 lg:relative lg:inset-auto lg:block"
              : "hidden lg:relative lg:block"
          } lg:h-full lg:min-h-0 lg:w-2/3 lg:shrink-0`}
        >
          {open3D && (
            <Suspense fallback={null}>
              <Map3DDialog
                items={items3D}
                onClose={() => setOpen3D(false)}
                onFallback={(m) => {
                  toast.error(`${m} Showing the 2D map.`);
                  setOpen3D(false);
                }}
              />
            </Suspense>
          )}
          <ClientOnly
            fallback={
              <div className="flex h-full items-center justify-center p-6 text-sm text-muted-foreground">
                Loading map…
              </div>
            }
          >
            <Suspense
              fallback={
                <div className="flex h-full items-center justify-center p-6 text-sm text-muted-foreground">
                  Loading map…
                </div>
              }
            >
              <SlotMap
                slots={sorted}
                center={cameraCenter}
                rate={rate}
                windowPrices={windowPrices}
                destination={destination}
                here={
                  located && accuracyMeters != null
                    ? { lat: origin[0], lng: origin[1], accuracyMeters }
                    : null
                }
                fitRequest={fitRequest}
                fitPadding={fitPadding}
                onUserGesture={handleUserGesture}
                onShowList={() => setView("list")}
                onSelect={openSlot}
                onDestinationChange={handleDestinationChange}
                selectedId={selectedSlotId}
                onPinClick={selectSlot}
                onViewportChange={handleViewportChange}
                onFitSettled={handleFitSettled}
                onMapClick={() => setSelectedSlotId(null)}
                onLocate={() => locate(true)}
              />
            </Suspense>
          </ClientOnly>

          {/* One visible pill per viewport: mobile bottom-centre above BottomTabs (hidden
              while the bottom sheet is open); desktop top-left below the destination field. */}
          {showAreaPill && !selectedSlot && (
            <div className="absolute bottom-24 left-1/2 z-20 -translate-x-1/2 lg:hidden">
              {areaPill}
            </div>
          )}
          {showAreaPill && (
            <div className="absolute left-4 top-20 z-20 hidden lg:block">{areaPill}</div>
          )}

          {selectedSlot && (
            <MapSlotSheet
              slot={selectedSlot}
              walk={walkFor(selectedSlot)}
              priceText={priceFor(selectedSlot)}
              statusText={selectedStatus}
              onOpen={() => openSlot(selectedSlot.id)}
              onClose={() => setSelectedSlotId(null)}
            />
          )}
        </div>
        <div
          ref={listScrollRef}
          className={`${
            view === "list"
              ? "relative z-10 flex-1 px-4 pb-8 pt-4 lg:relative lg:z-auto lg:block"
              : "hidden lg:relative lg:block"
          } space-y-3 overscroll-contain lg:h-full lg:w-1/3 lg:overflow-y-auto lg:scroll-pt-4 lg:border-l lg:border-border/60 lg:px-5 lg:pb-6 lg:pt-4`}
        >
          <div role="group" aria-label="Sort results" className="flex flex-wrap gap-1.5">
            {SORT_TABS.map((tab) => (
              <button
                key={tab.mode}
                onClick={() => setSortMode(tab.mode)}
                aria-pressed={sortMode === tab.mode}
                className={`min-h-9 rounded-full px-3 text-xs font-semibold transition-colors ${sortMode === tab.mode ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground hover:bg-muted/70"}`}
              >
                {tab.label}
              </button>
            ))}
          </div>
          {sorted.length > 0 && (
            <div role="status" className="px-1 text-xs font-semibold text-muted-foreground">
              {sorted.length} {sorted.length === 1 ? "spot" : "spots"}{" "}
              {destination ? `near ${destination.label}` : "near you"}
              {windowActive ? ` · ${openCount} free for your time` : ""}
            </div>
          )}
          {win && search.isFetching && (
            <div aria-hidden className="space-y-3">
              {[0, 1].map((i) => (
                <div key={i} className="h-40 rounded-2xl bg-muted animate-pulse" />
              ))}
            </div>
          )}
          {windowActive && sorted.length > 0 && openCount === 0 && (
            <p role="status" className="text-center text-sm text-muted-foreground py-4">
              Nothing available for that time. Try a different time.
            </p>
          )}
          {sorted.map((s) => (
            <div
              key={s.id}
              ref={(el) => {
                if (el) listRefs.current.set(s.id, el);
                else listRefs.current.delete(s.id);
              }}
            >
              <SlotCard
                demand={demandFor(s)}
                slot={s}
                anchor={anchor}
                destinationLabel={destination?.label ?? null}
                favorited={favSet.has(s.id)}
                selected={selectedSlotId === s.id}
                onFav={() => toggleFav(s.id)}
                onClick={() => openSlot(s.id)}
                windowResult={windowActive ? (results.get(s.id) ?? null) : undefined}
              />
            </div>
          ))}
          {sorted.length === 0 && (
            <div className="py-8 text-center lg:py-12">
              <p className="text-sm text-muted-foreground">
                {slots.length === 0
                  ? `No spaces are listed ${
                      destination ? `near ${destination.label}` : "near you"
                    } yet.`
                  : "No slots match your filters."}
              </p>
              {slots.length > 0 && hasActiveFilters && (
                <button
                  type="button"
                  onClick={clearFilters}
                  className="mt-3 min-h-11 rounded-full border border-border px-4 text-xs font-semibold transition-colors hover:bg-muted"
                >
                  Clear filters
                </button>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function SlotCard({
  demand,
  slot,
  anchor,
  destinationLabel,
  favorited,
  selected,
  onFav,
  onClick,
  windowResult,
}: {
  windowResult?: {
    available: boolean;
    reason: QuoteReason;
    totalPrice: number;
    peak: boolean;
    label: string | null;
  } | null;
  demand?: DemandLevel;
  slot: Slot;
  anchor: [number, number];
  destinationLabel?: string | null;
  favorited: boolean;
  selected?: boolean;
  onFav: () => void;
  onClick: () => void;
}) {
  // Coordinates are approximate until paid, so the card shows walk time and keeps the
  // exact distance internal (it is only used for sorting).
  const walk = walkTimeLabel(
    haversineKm({ lat: anchor[0], lng: anchor[1] }, { lat: slot.lat, lng: slot.lng }) * 1000,
    destinationLabel ?? null,
  );
  const windowMode = windowResult !== undefined;
  // No result for this slot means "not in this area's list", not "unavailable".
  const unknown = windowMode && windowResult == null;
  // Without a window, open means the host's explicit open flag AND the listing not hidden
  // (status alone is not enough; is_available=false is filtered out of the map already).
  const hostOpen = slot.status === "open" && slot.is_available !== false;
  const full = windowMode ? !unknown && !windowResult!.available : !hostOpen;
  const reasonText = windowMode ? (windowResult ? REASON_TEXT[windowResult.reason] : null) : null;
  return (
    <div
      className={`relative card-elevated overflow-hidden transition-[transform,box-shadow] duration-200 ease-out lg:[@media(hover:hover)]:hover:-translate-y-1 lg:[@media(hover:hover)]:hover:shadow-lg ${
        selected ? "ring-2 ring-primary ring-offset-2 ring-offset-background" : ""
      } ${full ? "opacity-60" : ""}`}
    >
      <button onClick={onClick} className="w-full text-left active:scale-[0.98]">
        <div className="relative">
          {slot.photos[0] ? (
            <img src={slot.photos[0]} alt="" className="w-full h-40 object-cover" />
          ) : (
            <div className="w-full h-40 bg-muted grid place-items-center">
              <MapPin className="w-8 h-8 text-muted-foreground" />
            </div>
          )}
          <div className="absolute top-2 right-2 price-pill">
            {windowMode && windowResult ? (
              <>
                ₹{windowResult.totalPrice}
                <span className="opacity-70 font-semibold"> total</span>
              </>
            ) : (
              <>
                ₹{slot.hourly_rate}
                <span className="opacity-70 font-semibold">/hr</span>
              </>
            )}
          </div>
          {windowMode && full && (
            <div className="absolute top-2 left-2 px-2.5 py-1 rounded-full bg-foreground text-background text-[10px] font-black tracking-wider">
              {reasonText}
            </div>
          )}
          {!windowMode && full && (
            <div className="absolute top-2 left-2 px-2.5 py-1 rounded-full bg-foreground text-background text-[10px] font-black tracking-wider">
              FULL
            </div>
          )}
          {unknown && (
            <div className="absolute top-2 left-2 px-2.5 py-1 rounded-full bg-foreground/80 text-background text-[10px] font-black tracking-wider">
              {WINDOW_OUTSIDE_LABEL.toUpperCase()}
            </div>
          )}
          {!full && demand && (
            <div className="absolute bottom-2 left-2">
              <DemandBadge level={demand} />
            </div>
          )}
          {!full && !unknown && (
            <div className="absolute top-2 left-2 inline-flex items-center gap-1 rounded-full bg-success px-2.5 py-1 text-[10px] font-black tracking-wider text-success-foreground">
              <span className="h-1.5 w-1.5 rounded-full bg-success-foreground" />
              OPEN
            </div>
          )}
        </div>
        <div className="p-3.5">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0 flex-1">
              <div className="font-black truncate text-[15px]">{slot.name}</div>
              <div className="text-xs text-muted-foreground truncate flex items-center gap-1 mt-0.5">
                <MapPin className="w-3 h-3" />
                {slot.approx_area}
                {walk ? ` · ${walk}` : ""}
              </div>
            </div>
            {slot.rating > 0 && (
              <div className="chip">
                <span className="text-accent">★</span>
                {slot.rating.toFixed(1)}
              </div>
            )}
          </div>
          <div className="mt-2.5 flex items-center gap-1.5 flex-wrap">
            <span className="chip capitalize">{slot.vehicle_type}</span>
            {slotAmenities(slot).map((a) => (
              <span key={a.key} className="chip">
                <a.icon className="w-3 h-3" />
                {a.label}
              </span>
            ))}
            {windowResult?.peak && windowResult.available && (
              <span className="chip" title={windowResult.label ?? undefined}>
                Peak pricing
              </span>
            )}
            <span className="chip">Daily ₹{slot.daily_rate}</span>
          </div>
        </div>
      </button>
      <button
        onClick={onFav}
        aria-label={favorited ? "Remove from saved" : "Save spot"}
        className="absolute top-3 right-14 grid h-9 w-9 place-items-center rounded-full bg-card/95 text-foreground shadow-lg ring-1 ring-border/60 backdrop-blur"
        style={{ position: "absolute" }}
      >
        <Heart
          className={`h-4 w-4 ${favorited ? "fill-primary text-primary" : "text-foreground"}`}
        />
      </button>
    </div>
  );
}
