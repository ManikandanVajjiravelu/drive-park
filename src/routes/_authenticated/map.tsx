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
  useMyReservations,
  reviewsQuery,
  type Slot,
} from "@/lib/queries";
import { isMap3DEnabledHere, canUse3D } from "@/lib/map3d-support";
import { cameraPolicy, ownSlotIds } from "@/lib/map3d-camera";
import type { Map3DItem } from "@/components/Map3DDialog";
import { demandFromOccupancy, occupancyPercent, type DemandLevel } from "@/lib/pricing";
import { DemandBadge } from "@/components/PriceBreakdownCard";
import { ClientOnly } from "@/components/ClientOnly";
import { MapSlotSheet } from "@/components/MapSlotSheet";
import { MapFilterChips } from "@/components/map/MapFilterChips";
import { MapDetailsPanel } from "@/components/map/MapDetailsPanel";
import {
  CalendarDays,
  ChevronDown,
  MapPin,
  List as ListIcon,
  Filter,
  Heart,
  LocateFixed,
  Search,
  X,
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
import {
  formatArriveSummary,
  formatDateSummary,
  formatDurationLabel,
  localInput,
  recentBookingLabelFor,
} from "@/lib/map-discovery";
import {
  buildMapSearchParams,
  defaultLengthForRate,
  initialStateFromSearch,
  mapSearchKey,
  parseMapSearch,
  type MapDiscoveryUrlState,
  type MapUrlSearch,
  type MapWindowQuery,
} from "@/lib/map-discovery-url";

const SlotMap = lazy(() => import("@/components/SlotMap"));
const Map3DDialog = lazy(() => import("@/components/Map3DDialog"));

export const Route = createFileRoute("/_authenticated/map")({
  validateSearch: (search: Record<string, unknown>): MapUrlSearch => parseMapSearch(search),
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

/**
 * Mobile sheet sizing. The sheet never rises into the search header; when there is room it
 * also reserves the A3 pin band (selected bubble 58px + 8px margins) below the header so
 * sheet-aware pan always has a comfortable place for the selected pin. Tall content scrolls
 * inside the sheet; Directions/Book now stay in the fixed footer.
 */
const SHEET_MIN_USABLE_PX = 214;
const SHEET_PIN_BAND_PX = 58 + 16;

const SORT_TABS: { mode: MapSortMode; label: string }[] = [
  { mode: "best", label: "Best match" },
  { mode: "price", label: "Cheapest" },
  { mode: "distance", label: "Closest" },
];

const REASON_TEXT: Record<QuoteReason, string | null> = {
  ok: null,
  booked: "Booked at that time",
  closed: "Closed at that time",
  unavailable: "Not available",
  past: "Start time has passed",
};
const UNIT_LABEL = { hourly: "hours", daily: "days", monthly: "months" } as const;
const FALLBACK_ANCHOR: LatLng = { lat: CHENNAI[0], lng: CHENNAI[1] };

function MapPage() {
  // URL search is validated once by the route; the first render seeds all persisted state
  // from it, and later URL changes (Back/Forward) are applied by the sync effect below.
  const urlSearch = Route.useSearch();
  const defaultArriveRef = useRef(localInput(Date.now() + 15 * 60000));
  const initialRef = useRef<MapDiscoveryUrlState | null>(null);
  if (initialRef.current === null) {
    initialRef.current = initialStateFromSearch(urlSearch, {
      defaultArrive: defaultArriveRef.current,
      fallback: FALLBACK_ANCHOR,
    });
  }
  const initial = initialRef.current;

  const { data: allSlots = [], isLoading: slotsLoading } = useSlots();
  // Hosts can hide a listing with is_available=false; the map must not show it as open
  // (the public /park list already excludes those rows server-side). Filtering happens here
  // so the shared useSlots query stays untouched.
  const slots = useMemo(() => allSlots.filter((s) => s.is_available !== false), [allSlots]);
  const { data: favorites = [] } = useMyFavorites();
  const { data: lots = {} } = useLotOccupancy();
  // Own reservations only (RLS) — used solely for the genuine "You booked here …" line.
  const { data: myReservations = [] } = useMyReservations();

  const demandFor = (s: Slot): DemandLevel | undefined => {
    const lot = s.lot_id ? lots[s.lot_id] : undefined;
    if (!lot || !lot.total_slots) return undefined;
    return demandFromOccupancy(occupancyPercent(lot.occupied_slots, lot.total_slots)).level;
  };
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [view, setView] = useState<"map" | "list">(initial.view);
  const [origin, setOrigin] = useState<[number, number]>(CHENNAI);
  const [located, setLocated] = useState(false);
  const [locNotice, setLocNotice] = useState<string | null>(null);
  const [destination, setDestination] = useState<{
    lat: number;
    lng: number;
    label: string;
  } | null>(initial.destination);
  const placeMountRef = useRef<HTMLDivElement | null>(null);
  // Expandable date/time/duration editor and the selected-space sheet (collapsed by default).
  const [editorOpen, setEditorOpen] = useState(false);
  const [sheetExpanded, setSheetExpanded] = useState(false);
  const [sheetMaxHeight, setSheetMaxHeight] = useState<number | null>(null);
  // Recent picks live in localStorage, so they are read after mount: reading during
  // render would diverge between SSR and the browser and warn on hydration.
  const [recents, setRecents] = useState<RecentPlace[]>([]);
  useEffect(() => {
    setRecents(readRecentPlaces());
  }, []);
  // Camera is deliberately separate from `origin`: a late GPS fix moves the anchor for
  // search but must not yank a map the driver has already panned or aimed at a destination.
  // A deep link starts centred on its destination/window anchor instead of Chennai.
  const [cameraCenter, setCameraCenter] = useState<[number, number]>(
    initial.destination
      ? [initial.destination.lat, initial.destination.lng]
      : initial.win
        ? [initial.win.lat, initial.win.lng]
        : CHENNAI,
  );
  const [accuracyMeters, setAccuracyMeters] = useState<number | null>(null);
  const [fitRequest, setFitRequest] = useState<{
    id: string;
    anchor: LatLng;
    points: LatLng[];
  } | null>(null);
  const searchStartedAtRef = useRef(0);
  const pannedSinceSearchRef = useRef(false);
  const lastFittedWindowRef = useRef<string | null>(null);
  const headerCardRef = useRef<HTMLDivElement | null>(null);
  const mapPaneRef = useRef<HTMLDivElement | null>(null);
  // Measured fit padding for the mobile forced-dark shell (null on desktop / before the
  // first measurement; SlotMap falls back to its defaults and defers mobile fits).
  const [fitPadding, setFitPadding] = useState<{ top: number; bottom: number } | null>(null);
  const suppressRateResetRef = useRef(false);
  const [vehicle, setVehicle] = useState<"all" | "car" | "bike" | "both">(initial.vehicle);
  const [rate, setRate] = useState<"hourly" | "daily" | "monthly">(initial.rate);
  // null = no limit chosen yet → the slider sits at the max, hiding nothing.
  const [maxPriceChoice, setMaxPriceChoice] = useState<number | null>(initial.maxPriceChoice);
  const [amenities, setAmenities] = useState<Set<AmenityKey>>(
    () => new Set(initial.amenities as AmenityKey[]),
  );
  const [slotTypes, setSlotTypes] = useState<Set<SlotType>>(
    () => new Set(initial.slotTypes as SlotType[]),
  );
  // Quick-chip-only filters; Covered/EV and Lowest Price use the existing state above.
  const [openNow, setOpenNow] = useState(initial.openNow);
  const [minRating, setMinRating] = useState<number | null>(initial.minRating);
  const [showFilters, setShowFilters] = useState(false);
  const [sortMode, setSortMode] = useState<MapSortMode>(initial.sortMode);
  const [selectedSlotId, setSelectedSlotId] = useState<string | null>(initial.selectedSlotId);

  // Camera and the "search this area" gate. The pill only appears after a real user
  // pan/zoom: pillBaseline is the post-fit camera centre (or the search anchor until a fit
  // settles), and userMovedSinceFit stops the programmatic fit from ever counting as a pan.
  const [viewport, setViewport] = useState<LatLng | null>(null);
  const [pillBaseline, setPillBaseline] = useState<LatLng | null>(
    initial.win ? { lat: initial.win.lat, lng: initial.win.lng } : null,
  );
  const [userMovedSinceFit, setUserMovedSinceFit] = useState(false);
  const [showAreaPill, setShowAreaPill] = useState(false);

  // "When?" time-window search.
  const [arrive, setArrive] = useState(initial.arrive);
  const [length, setLength] = useState(initial.length);
  const [win, setWin] = useState<MapWindowQuery | null>(initial.win);
  // Previous rate/window, so URL-restored max-price survives mount and URL apply, while a
  // normal rate/window change still resets the limit as before.
  const rateRef = useRef(rate);
  const winRef = useRef(win);
  // URL sync bookkeeping: applied = URL state currently reflected in the page; pending =
  // a replace-navigation we just issued (its echo must not be applied back as "external").
  const appliedSearchKeyRef = useRef(mapSearchKey(urlSearch));
  const pendingWriteKeyRef = useRef<string | null>(null);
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
      rateRef.current = rate;
      return;
    }
    if (rateRef.current === rate) return;
    rateRef.current = rate;
    setWin(null);
    setMaxPriceChoice(null);
    setLength(defaultLengthForRate(rate));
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
  // Skipped for the mount state and URL-restored state (refs are updated together), so a
  // shared link's max-price filter survives loading.
  useEffect(() => {
    if (winRef.current === win) return;
    winRef.current = win;
    setMaxPriceChoice(null);
  }, [win]);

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
  // One selected space drives the mobile sheet and the desktop side panel. It is resolved
  // from the full visible slot list first, then the filtered/sorted list: a deep link (or a
  // filter change after selecting a pin) keeps the selected place open even when the active
  // filters hide it, and shows an explicit "outside your active filters" notice instead of
  // silently clearing the selection or the filters.
  const selectedSlot = useMemo(() => {
    if (!selectedSlotId) return null;
    return (
      sorted.find((s) => s.id === selectedSlotId) ??
      slots.find((s) => s.id === selectedSlotId) ??
      null
    );
  }, [sorted, slots, selectedSlotId]);
  const selectedOutsideFilters = Boolean(
    selectedSlot && !sorted.some((s) => s.id === selectedSlot.id),
  );
  // The map still draws the selected pin when filters hide it (and the panel/sheet explains
  // that it is outside the active filters); all other pins/list rows remain filtered.
  const mapSlots = useMemo(
    () => (selectedSlot && selectedOutsideFilters ? [...sorted, selectedSlot] : sorted),
    [sorted, selectedSlot, selectedOutsideFilters],
  );
  // A slot deep-linked from the URL (?slot=…) is centred once when its data arrives, even
  // when the current filters hide it; ordinary pin taps keep the map where the driver is.
  const initialSelectionRef = useRef(Boolean(initial.selectedSlotId));
  useEffect(() => {
    if (!initialSelectionRef.current || !selectedSlot) return;
    initialSelectionRef.current = false;
    setCameraCenter([selectedSlot.lat, selectedSlot.lng]);
  }, [selectedSlot]);

  // Leaving the map (List view) dismisses the sheet instead of resurrecting it later.
  useEffect(() => {
    if (view !== "map") setSelectedSlotId(null);
  }, [view]);

  // A selected-slot link whose slot does not exist (or is hidden/unavailable) is cleared
  // once the full slot list has loaded. Filters and other URL state are left alone. While
  // loading, the id and URL are kept so the details can open when the data arrives.
  useEffect(() => {
    if (!selectedSlotId || slotsLoading) return;
    if (!slots.some((s) => s.id === selectedSlotId)) {
      initialSelectionRef.current = false;
      setSelectedSlotId(null);
      setSheetExpanded(false);
    }
  }, [selectedSlotId, slots, slotsLoading]);

  // Collapse the mobile sheet whenever a different space is selected or it closes.
  useEffect(() => {
    setSheetExpanded(false);
  }, [selectedSlotId]);

  // Reviews for the selected space only (existing per-slot query; RLS allows authenticated
  // reads). Counts are never added to every marker/card — no backend aggregate here.
  const selectedReviews = useQuery({
    ...reviewsQuery(selectedSlot?.id ?? ""),
    enabled: Boolean(selectedSlot),
  });
  const selectedReviewCount =
    selectedSlot && selectedReviews.data ? selectedReviews.data.length : null;
  const recentBookingLabel = selectedSlot
    ? recentBookingLabelFor(myReservations, selectedSlot.id)
    : null;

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

  /** Open/close the expandable date/time/duration editor (mutually exclusive with filters
   *  and the selected sheet so the floating header never grows over the sheet). */
  function toggleEditor() {
    if (editorOpen) {
      setEditorOpen(false);
      return;
    }
    setShowFilters(false);
    setSelectedSlotId(null);
    setSheetExpanded(false);
    setEditorOpen(true);
  }

  /** Filter panel is mutually exclusive with the editor and the selected sheet. */
  function toggleFilters() {
    const next = !showFilters;
    if (next) {
      setEditorOpen(false);
      setSelectedSlotId(null);
      setSheetExpanded(false);
    }
    setShowFilters(next);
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

  /**
   * Location is requested only when the driver explicitly activates "My location" — never
   * on mount. Permission denial is non-blocking: the message lives in the dismissible
   * notice under the search bar and manual destination search stays fully usable.
   */
  function locate() {
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      const message = "Location isn't available on this device.";
      setLocNotice(message);
      toast.error(message);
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
        // An explicit tap always recentres the map on the fresh fix.
        setCameraCenter([lat, lng]);
        clearDestination([lat, lng]);
      },
      (err) => {
        const denied = err.code === err.PERMISSION_DENIED;
        const message = denied
          ? "Location permission is off. Allow it in your browser settings to see spaces near you."
          : "Couldn't get your location. Showing Chennai.";
        setLocNotice(message);
        toast.error(message);
      },
      { timeout: 8000 },
    );
  }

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
  function beginSearch(next: MapWindowQuery) {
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
    // Clearing the destination leaves no selected-place context: close the sheet/editor so
    // the re-search fit runs with the normal header measurement and the full card returns.
    setEditorOpen(false);
    setSelectedSlotId(null);
    setSheetExpanded(false);
    const next = point ?? origin;
    if (win) beginSearch({ ...win, lat: next[0], lng: next[1] });
  }

  /** Pick or clear: update the anchor, then issue exactly one search. */
  function handleDestinationChange(pick: { lat: number; lng: number; label: string }) {
    setDestination(pick);
    setEditorOpen(false);
    setSelectedSlotId(null);
    setSheetExpanded(false);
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
    // Search is an explicit action: collapse the editor so results, map and sheet get the
    // compact header back (validation errors already had their chance inside the editor).
    setEditorOpen(false);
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

  /**
   * URL persistence (validated by the route's validateSearch). State → URL is a debounced
   * replace navigation of only non-default params, so a clean /map stays clean; URL → state
   * runs only for external changes (browser Back/Forward, a pasted link), and the echo of
   * our own replace is ignored. Nothing private ever enters the URL: destination label/coords
   * chosen by the driver, public slot id, and filter/search state only.
   */
  const urlStateForBuild = useMemo<MapDiscoveryUrlState>(
    () => ({
      destination,
      arrive,
      defaultArrive: defaultArriveRef.current,
      length,
      rate,
      win,
      vehicle,
      amenities: [...amenities],
      slotTypes: [...slotTypes],
      maxPriceChoice,
      openNow,
      minRating,
      sortMode,
      view,
      selectedSlotId,
    }),
    [
      destination,
      arrive,
      length,
      rate,
      win,
      vehicle,
      amenities,
      slotTypes,
      maxPriceChoice,
      openNow,
      minRating,
      sortMode,
      view,
      selectedSlotId,
    ],
  );
  const builtSearch = useMemo(() => buildMapSearchParams(urlStateForBuild), [urlStateForBuild]);
  const builtSearchKey = mapSearchKey(builtSearch);
  const urlSearchKey = mapSearchKey(urlSearch);

  useEffect(() => {
    if (builtSearchKey === appliedSearchKeyRef.current) return;
    if (typeof window === "undefined") return;
    const timer = window.setTimeout(() => {
      if (builtSearchKey === appliedSearchKeyRef.current) return;
      appliedSearchKeyRef.current = builtSearchKey;
      pendingWriteKeyRef.current = builtSearchKey;
      void navigate({ to: "/map", search: builtSearch, replace: true });
    }, 200);
    return () => window.clearTimeout(timer);
  }, [builtSearchKey, builtSearch, navigate]);

  useEffect(() => {
    if (pendingWriteKeyRef.current && urlSearchKey === pendingWriteKeyRef.current) {
      // Echo of our own replace navigation: the URL already matches the state.
      pendingWriteKeyRef.current = null;
      appliedSearchKeyRef.current = urlSearchKey;
      return;
    }
    if (urlSearchKey === appliedSearchKeyRef.current) return;
    pendingWriteKeyRef.current = null;
    appliedSearchKeyRef.current = urlSearchKey;
    const next = initialStateFromSearch(urlSearch, {
      defaultArrive: defaultArriveRef.current,
      fallback: FALLBACK_ANCHOR,
    });
    // Update refs first so the max-price reset effects don't wipe a URL-restored limit when
    // the restored rate/window differs from the previous state.
    rateRef.current = next.rate;
    winRef.current = next.win;
    setDestination(next.destination);
    setArrive(next.arrive);
    setLength(next.length);
    setRate(next.rate);
    setWin(next.win);
    setVehicle(next.vehicle);
    setAmenities(new Set(next.amenities as AmenityKey[]));
    setSlotTypes(new Set(next.slotTypes as SlotType[]));
    setMaxPriceChoice(next.maxPriceChoice);
    setOpenNow(next.openNow);
    setMinRating(next.minRating);
    setSortMode(next.sortMode);
    setView(next.view);
    setSelectedSlotId(next.selectedSlotId);
    // Centre a restored destination/window, or a selected slot if the URL has neither
    // (Back/Forward to a ?slot=… link). If the slot list is still loading, the
    // initialSelectionRef effect centres once it arrives.
    let centredSelection = false;
    if (next.selectedSlotId) {
      const target = slots.find((s) => s.id === next.selectedSlotId);
      if (target) {
        setCameraCenter([target.lat, target.lng]);
        centredSelection = true;
      } else if (next.destination) {
        setCameraCenter([next.destination.lat, next.destination.lng]);
      } else if (next.win) {
        setCameraCenter([next.win.lat, next.win.lng]);
      }
    } else if (next.destination) {
      setCameraCenter([next.destination.lat, next.destination.lng]);
    } else if (next.win) {
      setCameraCenter([next.win.lat, next.win.lng]);
    }
    // If the slot list was still loading when the URL was applied, the initialSelectionRef
    // effect centres the selected slot as soon as it arrives.
    initialSelectionRef.current = Boolean(next.selectedSlotId) && !centredSelection;
    setEditorOpen(false);
    setShowFilters(false);
    setSheetExpanded(false);
    setUserMovedSinceFit(false);
    setShowAreaPill(false);
    setPillBaseline(
      next.win
        ? { lat: next.win.lat, lng: next.win.lng }
        : next.destination
          ? { lat: next.destination.lat, lng: next.destination.lng }
          : null,
    );
    if (next.win) {
      // A restored window runs through the existing quote query and one-shot fit.
      searchStartedAtRef.current = Date.now();
      pannedSinceSearchRef.current = false;
      lastFittedWindowRef.current = null;
    }
    // urlSearch is read inside; urlSearchKey tracks its canonical contents.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [urlSearchKey]);

  /**
   * The open sheet never collides with the search header or BottomTabs: its max height is
   * the measured space between the header bottom and the map bottom (which ends above the
   * tabs). Internal scrolling handles tall content; the actions stay in a fixed footer.
   */
  useEffect(() => {
    if (!selectedSlot || typeof window === "undefined") {
      setSheetMaxHeight(null);
      return;
    }
    const pane = mapPaneRef.current;
    const header = headerCardRef.current;
    if (!pane || !header) return;
    const measure = () => {
      const paneRect = pane.getBoundingClientRect();
      const headerRect = header.getBoundingClientRect();
      if (paneRect.height <= 0 || headerRect.height <= 0) return;
      const raw = Math.floor(paneRect.bottom - headerRect.bottom - 8);
      const next = Math.max(
        120,
        raw >= SHEET_MIN_USABLE_PX + SHEET_PIN_BAND_PX ? raw - SHEET_PIN_BAND_PX : raw,
      );
      setSheetMaxHeight((prev) => (prev === next ? prev : next));
    };
    measure();
    const observers: ResizeObserver[] = [];
    if (typeof ResizeObserver !== "undefined") {
      const observer = new ResizeObserver(measure);
      observer.observe(pane);
      observer.observe(header);
      observers.push(observer);
    }
    window.addEventListener("resize", measure);
    window.addEventListener("orientationchange", measure);
    return () => {
      for (const observer of observers) observer.disconnect();
      window.removeEventListener("resize", measure);
      window.removeEventListener("orientationchange", measure);
    };
  }, [selectedSlot]);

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
      // Never leave the filter panel or date editor covering the selected sheet; the map
      // click handler in SlotMap passes through here only for pins.
      setShowFilters(false);
      setEditorOpen(false);
      initialSelectionRef.current = false;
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
  // Only an authoritative active-window quote total earns a price on the CTA. No window,
  // an unavailable verdict, or a slot outside the window results → plain "Book now".
  const selectedBookPrice =
    selectedSlot && windowActive && selectedWindow?.available && selectedWindow.total != null
      ? `₹${selectedWindow.total}`
      : null;

  // Date/time/duration summary for the compact search bar. Purely display of the form
  // state; the active search still comes from `win`/`search.data` only.
  const arriveSummary = formatArriveSummary(arrive);
  const dayTimeLine = arriveSummary
    ? `${arriveSummary.dayLabel}, ${arriveSummary.timeLabel}`
    : "Choose date & time";
  const durationLine = formatDurationLabel(length, rate);
  const dateSummaryLabel = formatDateSummary(arrive, length, rate);

  /**
   * One button, rendered on the map canvas: bottom-centre above BottomTabs on mobile
   * (hidden while the sheet is open) and top-left below the search bar on desktop.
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
        One header for both views: a floating search bar + chips over the map on mobile
        (map view), a normal-flow header above the list (list view), a centred header from
        768px (tablet full-width map), and a full-width dark band above the map/list split
        at lg. It stays a single DOM instance so the destination widget, date summary,
        expandable editor, Filter, Map/List, My location, 2D/3D (flagged), chips and filter
        panel each exist exactly once. `My location` also lives in the mobile map controls,
        with the header copy hidden in Map view so exactly one is visible per viewport/view.
        The wrapper is the measured header card: its bottom (search bar + chips + any open
        editor/panel) bounds map fit padding, the right-edge controls and the sheet-aware pan.
      */}
      <div
        ref={headerCardRef}
        data-map-header-card="true"
        className={`${
          view === "map"
            ? "absolute inset-x-3 top-3 z-30 mx-auto max-w-2xl md:inset-x-6 lg:static lg:inset-auto lg:z-auto lg:mx-0 lg:max-w-none"
            : "relative z-10 mx-3 mt-3 max-w-2xl md:mx-auto lg:static lg:mx-0 lg:mt-0 lg:z-auto lg:max-w-none"
        } lg:border-b lg:border-border/60 lg:bg-[var(--surface-dark)] lg:px-6 lg:py-3`}
      >
        <h1 className="sr-only">Find parking</h1>
        <div className="rounded-2xl border border-border/60 bg-card/95 p-2 text-foreground shadow-2xl backdrop-blur-xl lg:border-border/60 lg:bg-card/60 lg:shadow-none lg:backdrop-blur-none">
          {/* Row 1: Where to? + destination (Google Places widget) + Filter */}
          <div className="flex items-center gap-1.5">
            <div className="min-w-0 flex-1">
              <div className="flex items-baseline justify-between gap-2 px-0.5">
                <span className="text-[10px] font-semibold uppercase leading-none tracking-[0.12em] text-muted-foreground">
                  Where to?
                </span>
                <span className="hidden items-baseline gap-1 text-[10px] font-semibold text-muted-foreground min-[380px]:flex">
                  <span className="max-w-[8.5rem] truncate">
                    {destination ? destination.label : located ? "Near you" : "Showing Chennai"}
                  </span>
                  <span aria-hidden>·</span>
                  <span className="shrink-0 font-bold text-primary">
                    {openCount} {windowActive ? "free then" : "open"}
                  </span>
                </span>
              </div>
              <div
                ref={placeMountRef}
                className="mt-0.5 w-full [&_gmp-place-autocomplete]:w-full"
              />
            </div>
            <button
              type="button"
              onClick={toggleFilters}
              aria-expanded={showFilters}
              className={`flex min-h-11 shrink-0 items-center gap-1.5 rounded-full px-3 text-xs font-semibold transition-colors ${
                showFilters
                  ? "bg-primary text-primary-foreground"
                  : "bg-muted text-foreground hover:bg-muted/70"
              }`}
            >
              <Filter className="h-3.5 w-3.5" aria-hidden />
              Filter
              {filterCount > 0 && (
                <span className="inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-accent px-1 text-[10px] font-black leading-none text-accent-foreground">
                  {filterCount}
                </span>
              )}
            </button>
          </div>

          {/* Row 2: date/duration summary (opens the editor) + Map/List + My location + 2D/3D */}
          <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={toggleEditor}
              aria-expanded={editorOpen}
              aria-controls="map-search-editor"
              aria-label={`Date and duration: ${dateSummaryLabel}`}
              className={`flex min-h-11 min-w-0 flex-1 items-center gap-2 rounded-xl px-2.5 text-left transition-colors lg:min-w-[14rem] lg:flex-none ${
                editorOpen ? "bg-primary/15 ring-1 ring-primary/40" : "bg-muted hover:bg-muted/70"
              }`}
            >
              <CalendarDays className="h-4 w-4 shrink-0 text-primary" aria-hidden />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-xs font-bold">{dayTimeLine}</span>
                <span className="block truncate text-[10px] font-semibold text-muted-foreground">
                  {durationLine}
                  {win ? (windowActive ? " · active search" : " · searching…") : ""}
                </span>
              </span>
              <ChevronDown
                className={`h-4 w-4 shrink-0 text-muted-foreground transition-transform duration-150 motion-reduce:transition-none ${editorOpen ? "rotate-180" : ""}`}
                aria-hidden
              />
            </button>

            <div className="flex shrink-0 rounded-full bg-muted p-1 lg:hidden">
              <button
                type="button"
                onClick={() => setView("map")}
                aria-label="Map"
                title="Map"
                aria-pressed={view === "map"}
                className={`grid min-h-11 min-w-11 place-items-center rounded-full px-3 transition-colors ${view === "map" ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground"}`}
              >
                <MapPin className="h-4 w-4" aria-hidden />
              </button>
              <button
                type="button"
                onClick={() => setView("list")}
                aria-label="List"
                title="List"
                aria-pressed={view === "list"}
                className={`grid min-h-11 min-w-11 place-items-center rounded-full px-3 transition-colors ${view === "list" ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground"}`}
              >
                <ListIcon className="h-4 w-4" aria-hidden />
              </button>
            </div>

            {/* Mobile Map view uses the right-edge map controls for My location; the header
                copy stays for the mobile List view and desktop (exactly one visible). */}
            <button
              type="button"
              onClick={() => locate()}
              aria-label="My location"
              title="My location"
              className={`${view === "map" ? "hidden lg:grid" : "grid"} h-11 w-11 shrink-0 place-items-center rounded-full bg-muted text-foreground hover:bg-muted/70`}
            >
              <LocateFixed className="h-4 w-4" aria-hidden />
            </button>
            {show3DToggle && (
              <div
                role="group"
                aria-label="Map view"
                className="flex shrink-0 rounded-full bg-muted p-1 text-xs font-bold text-foreground"
              >
                <button
                  type="button"
                  aria-pressed={!open3D}
                  onClick={() => setOpen3D(false)}
                  className={`min-h-11 min-w-11 rounded-full px-2.5 ${!open3D ? "bg-primary text-primary-foreground" : ""}`}
                >
                  2D
                </button>
                <button
                  type="button"
                  aria-pressed={open3D}
                  onClick={start3D}
                  className={`min-h-11 min-w-11 rounded-full px-2.5 ${open3D ? "bg-primary text-primary-foreground" : ""}`}
                >
                  3D
                </button>
              </div>
            )}
          </div>

          {/* Expandable date/time/duration editor: preserves the existing accessible names
              (`When? Arrive`, `Length`, `Search`) and validation/error semantics. */}
          {editorOpen && (
            <div id="map-search-editor" className="mt-2 border-t border-border/60 pt-2">
              <form
                className="flex flex-wrap items-end gap-1.5 text-xs lg:gap-2"
                aria-label="When do you need parking?"
                onSubmit={(e) => {
                  e.preventDefault();
                  submitWindow();
                }}
              >
                <label className="w-full min-w-0 lg:w-64 lg:flex-none">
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
                {destination && (
                  <button
                    type="button"
                    onClick={() => clearDestination()}
                    aria-label="Clear destination"
                    className="min-h-11 shrink-0 rounded-full bg-muted px-2.5 font-semibold"
                  >
                    Clear destination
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
              {!destination && recents.length > 0 && (
                <div className="mt-2 flex flex-wrap items-center gap-1.5 text-xs">
                  <span className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                    Recent
                  </span>
                  {recents.map((place) => (
                    <button
                      key={`${place.lat},${place.lng}`}
                      type="button"
                      onClick={() =>
                        handleDestinationChange({
                          lat: place.lat,
                          lng: place.lng,
                          label: place.label,
                        })
                      }
                      aria-label={`Recent: ${place.label}`}
                      className="min-h-11 max-w-[11rem] truncate rounded-full bg-muted px-3 font-semibold hover:bg-muted/70"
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
                    className="min-h-11 px-2 font-semibold text-muted-foreground"
                  >
                    Clear recent
                  </button>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Quick chips are always visible directly below the search bar (one row everywhere). */}
        <div className="mt-2">
          <MapFilterChips pressed={chipPressed} onToggle={toggleChip} windowActive={windowActive} />
        </div>

        {locNotice && (
          <div
            role="status"
            className="mt-2 flex items-start justify-between gap-2 rounded-xl border border-border/60 bg-card/95 px-3 py-1.5 text-xs font-semibold text-foreground shadow-2xl backdrop-blur-xl"
          >
            <span className="min-w-0 py-2">{locNotice}</span>
            <button
              type="button"
              onClick={() => setLocNotice(null)}
              aria-label="Dismiss location message"
              className="-mr-2 grid h-11 w-11 shrink-0 place-items-center rounded-full text-muted-foreground hover:bg-muted"
            >
              <X className="h-4 w-4" aria-hidden />
            </button>
          </div>
        )}

        {win && search.isError && (
          <div
            role="alert"
            className="mt-2 flex items-center justify-between gap-2 rounded-xl border border-destructive/40 bg-card/95 px-3 py-1.5 text-xs font-semibold text-foreground shadow-2xl backdrop-blur-xl"
          >
            <span className="min-w-0 py-2">
              {(search.error as Error)?.message || "Search failed."}
            </span>
            <button
              type="button"
              onClick={() => search.refetch()}
              className="min-h-11 shrink-0 rounded-full bg-muted px-3 font-semibold hover:bg-muted/70"
            >
              Retry
            </button>
          </div>
        )}

        {truncated && (
          <p
            role="status"
            className="mt-2 rounded-xl border border-border/60 bg-card/95 px-3 py-2 text-xs font-semibold text-muted-foreground shadow-lg backdrop-blur-xl"
          >
            Showing the nearest {SEARCH_RESULT_CAP} — narrow your search
          </p>
        )}

        {!editorOpen && showFilters && (
          <div
            aria-live="polite"
            className="mt-2 max-h-[55dvh] space-y-3 overflow-y-auto rounded-2xl border border-border/60 bg-card/95 p-3 text-xs shadow-2xl backdrop-blur-xl animate-in fade-in slide-in-from-top-2 duration-200 lg:max-h-none lg:grid lg:grid-cols-2 lg:gap-x-8 lg:gap-y-4 lg:space-y-0 lg:overflow-visible lg:rounded-none lg:border-x-0 lg:border-b-0 lg:border-t lg:border-border/60 lg:bg-transparent lg:p-0 lg:pt-3 lg:shadow-none lg:backdrop-blur-none lg:animate-none xl:grid-cols-3"
          >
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
                    className={`min-h-11 px-3.5 rounded-full capitalize font-semibold ${vehicle === v ? "bg-primary text-primary-foreground" : "bg-muted"}`}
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
                    className={`min-h-11 px-3.5 rounded-full capitalize font-semibold ${rate === r ? "bg-primary text-primary-foreground" : "bg-muted"}`}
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
                      className={`min-h-11 px-3.5 rounded-full font-semibold ${on ? "bg-primary text-primary-foreground" : "bg-muted"}`}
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
                      className={`flex min-h-11 items-center gap-1 px-3.5 rounded-full font-semibold ${on ? "bg-primary text-primary-foreground" : "bg-muted"}`}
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
                slots={mapSlots}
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
                onMapClick={() => {
                  setSelectedSlotId(null);
                  setEditorOpen(false);
                }}
                onLocate={() => locate()}
                placeMountRef={placeMountRef}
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
            <div className="absolute left-4 top-4 z-20 hidden lg:block">{areaPill}</div>
          )}

          {/* Mobile Map view has no list column, so an empty result set gets its own clear
              overlay with the same "Clear filters" escape hatch (desktop shows it in the
              list column). Hidden while loading/erroring or while a selected sheet is open. */}
          {!selectedSlot &&
            view === "map" &&
            !slotsLoading &&
            sorted.length === 0 &&
            !(win && (search.isFetching || search.isError)) && (
              <div
                role="status"
                className="absolute inset-x-4 bottom-28 z-20 mx-auto max-w-sm rounded-2xl border border-border/60 bg-card/95 p-4 text-center text-card-foreground shadow-2xl backdrop-blur-xl lg:hidden"
              >
                <p className="text-sm font-semibold">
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
                    className="mt-3 min-h-11 rounded-full border border-border bg-muted px-4 text-xs font-semibold text-foreground transition-colors hover:bg-muted/70"
                  >
                    Clear filters
                  </button>
                )}
              </div>
            )}

          {selectedSlot && (
            <MapSlotSheet
              mode="discovery"
              slot={selectedSlot}
              walk={walkFor(selectedSlot)}
              priceText={priceFor(selectedSlot)}
              statusText={selectedStatus}
              rating={selectedSlot.rating}
              reviewCount={selectedReviewCount}
              favorited={favSet.has(selectedSlot.id)}
              onToggleFavorite={() => toggleFav(selectedSlot.id)}
              recentBookingLabel={recentBookingLabel}
              outsideFilters={selectedOutsideFilters}
              bookPriceText={selectedBookPrice}
              expanded={sheetExpanded}
              onToggleExpand={() => setSheetExpanded((v) => !v)}
              maxHeight={sheetMaxHeight}
              onOpen={() => openSlot(selectedSlot.id)}
              onClose={() => {
                setSelectedSlotId(null);
                setSheetExpanded(false);
              }}
            />
          )}
        </div>
        {/*
          Right column. Desktop (lg+): the results list when nothing is selected, or the
          selected place's details in the same column (never a second competing panel) with
          "Back to results". Mobile/tablet: this column is the List view only; selecting a
          pin opens the bottom sheet over the map instead.
        */}
        <div
          className={`${
            view === "list" ? "relative z-10 flex-1 px-4 pb-8 pt-4" : "hidden"
          } lg:relative lg:z-auto lg:flex lg:h-full lg:min-h-0 lg:w-1/3 lg:shrink-0 lg:flex-col lg:border-l lg:border-border/60 ${
            selectedSlot ? "lg:overflow-hidden" : ""
          }`}
        >
          {selectedSlot ? (
            <MapDetailsPanel
              slot={selectedSlot}
              walk={walkFor(selectedSlot)}
              priceText={priceFor(selectedSlot)}
              statusText={selectedStatus}
              rating={selectedSlot.rating}
              reviewCount={selectedReviewCount}
              favorited={favSet.has(selectedSlot.id)}
              onToggleFavorite={() => toggleFav(selectedSlot.id)}
              recentBookingLabel={recentBookingLabel}
              outsideFilters={selectedOutsideFilters}
              bookPriceText={selectedBookPrice}
              onOpen={() => openSlot(selectedSlot.id)}
              onBack={() => {
                setSelectedSlotId(null);
                setSheetExpanded(false);
              }}
            />
          ) : (
            <div
              ref={listScrollRef}
              className={`space-y-3 overscroll-contain lg:min-h-0 lg:flex-1 lg:overflow-y-auto lg:scroll-pt-4 lg:px-5 lg:pb-6 lg:pt-4 ${
                view === "list" ? "md:mx-auto md:w-full md:max-w-2xl lg:mx-0 lg:max-w-none" : ""
              }`}
            >
              <div role="group" aria-label="Sort results" className="flex flex-wrap gap-1.5">
                {SORT_TABS.map((tab) => (
                  <button
                    key={tab.mode}
                    onClick={() => setSortMode(tab.mode)}
                    aria-pressed={sortMode === tab.mode}
                    className={`min-h-11 rounded-full px-3.5 text-xs font-semibold transition-colors ${sortMode === tab.mode ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground hover:bg-muted/70"}`}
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
