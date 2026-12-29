import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeft,
  CalendarClock,
  Check,
  Clock,
  MapPin,
  ShieldCheck,
  Star,
  Zap,
} from "lucide-react";
import { PublicHeader } from "@/components/PublicHeader";
import { VerifiedHostBadge } from "@/components/VerifiedHostBadge";
import { DURATION_LIMITS } from "@/lib/bookings.schema";
import {
  defaultGuestLength,
  buildGuestDetailPath,
  buildSlotBookingPath,
  guestDurationLabel,
  guestRateLabel,
  guestRatePrice,
  parseGuestWindowSearch,
  validateGuestWindow,
  type GuestRate,
  type GuestWindowPrefs,
} from "@/lib/guest-booking";
import { slotAmenities } from "@/lib/amenities";
import { isValidDuration } from "@/lib/map-helpers";
import type { QuoteReason } from "@/lib/quote";
import { listPublicSlotsFn } from "@/lib/public-slots.functions";
import { searchSlotsForWindow } from "@/lib/search.functions";
import { supabase } from "@/integrations/supabase/client";

const SLOTS_LIMIT = 100;

const REASON_TEXT: Record<QuoteReason, string> = {
  ok: "",
  booked: "Booked at that time",
  closed: "Closed at that time",
  unavailable: "Not available",
  past: "Start time has passed",
};

const RATES: GuestRate[] = ["hourly", "daily", "monthly"];

export const Route = createFileRoute("/park/$id")({
  ssr: false,
  validateSearch: (search: Record<string, unknown>): GuestWindowPrefs =>
    parseGuestWindowSearch(search),
  component: GuestParkDetail,
});

function GuestParkDetail() {
  const { id } = Route.useParams();
  const search = Route.useSearch();
  const navigate = useNavigate();
  const nowRef = useRef(Date.now());
  const [arrive, setArrive] = useState(search.arrive);
  const [length, setLength] = useState(search.length);
  const [rate, setRate] = useState<GuestRate>(search.rate);
  const [formError, setFormError] = useState<string | null>(null);
  const [request, setRequest] = useState<{
    startTime: string;
    duration: number;
    rateType: GuestRate;
    attempt: number;
  } | null>(null);
  const [busy, setBusy] = useState(false);
  const [signedIn, setSignedIn] = useState(false);

  const runSlots = useServerFn(listPublicSlotsFn);
  const runSearch = useServerFn(searchSlotsForWindow);

  useEffect(() => {
    let active = true;
    supabase.auth.getSession().then(({ data }) => {
      if (active) setSignedIn(Boolean(data.session));
    });
    const { data: sub } = supabase.auth.onAuthStateChange((_event, session) => {
      setSignedIn(Boolean(session));
    });
    return () => {
      active = false;
      sub.subscription.unsubscribe();
    };
  }, []);

  const { data, isPending, isError, refetch } = useQuery({
    queryKey: ["guest-slot-detail", id],
    queryFn: () => runSlots({ data: { limit: SLOTS_LIMIT } }),
    staleTime: 60_000,
    retry: false,
  });
  const slot = useMemo(() => (data ?? []).find((s) => s.id === id) ?? null, [data, id]);

  const validation = useMemo(
    () => validateGuestWindow({ arrive, length, rate }, nowRef.current),
    [arrive, length, rate],
  );
  const currentKey = validation.ok
    ? `${validation.startTime}|${validation.rate}|${validation.length}`
    : null;

  const availability = useQuery({
    queryKey: [
      "guest-slot-availability",
      id,
      request?.startTime,
      request?.duration,
      request?.rateType,
      request?.attempt,
    ],
    enabled: Boolean(slot && request),
    queryFn: async () => {
      if (!slot || !request) return null;
      const results = await runSearch({
        data: {
          startTime: request.startTime,
          duration: request.duration,
          rateType: request.rateType,
          lat: slot.public_lat,
          lng: slot.public_lng,
        },
      });
      return results.find((r) => r.slotId === id) ?? null;
    },
    staleTime: 30_000,
    retry: false,
  });

  const requestKey = request
    ? `${request.startTime}|${request.rateType}|${request.duration}`
    : null;
  const fresh = requestKey !== null && requestKey === currentKey && availability.isSuccess;
  const result = fresh ? (availability.data ?? null) : null;
  const unavailable = fresh && (result === null || !result.available);
  const checking = availability.isFetching;
  const availabilityReason = result
    ? REASON_TEXT[result.reason] || "Not available"
    : "Not available for this time";

  const amenities = slot ? slotAmenities(slot) : [];
  const ev = slot?.slot_type === "ev";
  const rating = slot && Number(slot.rating) > 0 ? Number(slot.rating).toFixed(1) : null;
  const detailNext = buildGuestDetailPath(id, { arrive, length, rate });

  function chooseRate(nextRate: GuestRate) {
    setRate(nextRate);
    if (!isValidDuration(length, DURATION_LIMITS[nextRate])) {
      setLength(defaultGuestLength(nextRate));
    }
    setFormError(null);
  }

  function checkAvailability() {
    const check = validateGuestWindow({ arrive, length, rate }, Date.now());
    if (!check.ok) {
      setFormError(check.error);
      return;
    }
    setFormError(null);
    setRequest({
      startTime: check.startTime,
      duration: check.length,
      rateType: check.rate,
      attempt: Date.now(),
    });
  }

  async function continueToBook() {
    const check = validateGuestWindow({ arrive, length, rate }, Date.now());
    if (!check.ok) {
      setFormError(check.error);
      return;
    }
    if (unavailable) return;
    setBusy(true);
    const path = buildSlotBookingPath(id, {
      startTime: check.startTime,
      length: check.length,
      rate: check.rate,
    });
    try {
      const { data: sessionData } = await supabase.auth.getSession();
      if (sessionData.session) {
        navigate({
          to: "/slot/$id",
          params: { id },
          search: { start: check.startTime, length: check.length, rate: check.rate },
        });
      } else {
        // The safe relative next keeps both the space and the chosen time/duration/rate
        // across sign-in (including OAuth callback), and the slot page prefills from it.
        navigate({ to: "/auth", search: { next: path } });
      }
    } finally {
      setBusy(false);
    }
  }

  const helperText = validation.ok ? null : validation.error;
  const continueNote = unavailable
    ? `${availabilityReason}. Try another time or duration.`
    : fresh && result?.available
      ? "Your time and duration are kept when you sign in."
      : availability.isError
        ? "Availability could not be checked right now. You can still continue; it is confirmed at booking."
        : validation.ok
          ? "Check availability to see your total before signing in."
          : "Choose a valid time and duration to continue.";

  return (
    <div className="mobile-shell">
      <PublicHeader next={detailNext} />
      <div className="px-4 pb-2">
        <Link
          to="/park"
          className="inline-flex min-h-11 items-center gap-1.5 text-sm font-semibold text-muted-foreground"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden />
          Back to map
        </Link>
      </div>

      {isPending ? (
        <div className="space-y-3 px-4 py-6" role="status" aria-live="polite">
          <div className="h-7 w-2/3 animate-pulse rounded-lg bg-muted" />
          <div className="h-4 w-1/2 animate-pulse rounded bg-muted" />
          <div className="h-36 animate-pulse rounded-2xl bg-muted" />
          <span className="sr-only">Loading space details…</span>
        </div>
      ) : isError ? (
        <div className="mx-4 mt-4 rounded-2xl border border-border bg-card p-5" role="alert">
          <h1 className="text-xl font-black">Couldn&apos;t load this space</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Check your connection and try again. You can still browse other spaces on the map.
          </p>
          <div className="mt-4 flex gap-2">
            <button
              type="button"
              onClick={() => refetch()}
              className="min-h-11 flex-1 rounded-xl bg-primary px-4 text-sm font-bold text-primary-foreground"
            >
              Try again
            </button>
            <Link
              to="/park"
              className="inline-flex min-h-11 flex-1 items-center justify-center rounded-xl border border-border px-4 text-sm font-semibold"
            >
              Browse map
            </Link>
          </div>
        </div>
      ) : !slot ? (
        <div className="mx-4 mt-4 rounded-2xl border border-border bg-card p-5">
          <h1 className="text-xl font-black">This space isn&apos;t available</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            It may be booked, hidden or no longer listed. Browse other spaces near you.
          </p>
          <Link
            to="/park"
            className="mt-4 inline-flex min-h-11 items-center justify-center rounded-xl bg-primary px-5 text-sm font-bold text-primary-foreground"
          >
            Find parking
          </Link>
        </div>
      ) : (
        <main className="space-y-4 px-4 pb-8">
          <section className="rounded-2xl border border-border bg-card p-4 text-card-foreground">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <h1 className="text-2xl font-black leading-tight tracking-tight">{slot.name}</h1>
                <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
                  <span className="inline-flex items-center gap-1">
                    <MapPin className="h-3.5 w-3.5" aria-hidden />
                    {slot.approx_area}
                  </span>
                  {rating ? (
                    <span
                      className="inline-flex items-center gap-1 font-semibold text-foreground"
                      aria-label={`Rated ${rating} out of 5`}
                    >
                      <Star className="h-3.5 w-3.5 fill-current text-amber-500" aria-hidden />
                      {rating}
                    </span>
                  ) : null}
                </p>
              </div>
              <VerifiedHostBadge verifiedHost={slot.verifiedHost} />
            </div>

            <div className="mt-3 flex flex-wrap gap-1.5">
              {amenities.map((a) => {
                const Icon = a.icon;
                return (
                  <span
                    key={a.key}
                    className="inline-flex items-center gap-1 rounded-full bg-muted px-2.5 py-1 text-[11px] font-semibold text-foreground"
                  >
                    <Icon className="h-3.5 w-3.5" aria-hidden />
                    {a.label}
                  </span>
                );
              })}
              {ev ? (
                <span className="inline-flex items-center gap-1 rounded-full bg-accent/70 px-2.5 py-1 text-[11px] font-semibold text-accent-foreground">
                  <Zap className="h-3.5 w-3.5" aria-hidden />
                  EV charging
                </span>
              ) : null}
            </div>

            <dl className="mt-4 grid grid-cols-3 gap-2 rounded-xl bg-muted/60 p-2 text-center">
              {RATES.map((r) => (
                <div key={r} className="rounded-lg px-1 py-1.5">
                  <dt className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
                    {guestRateLabel(r)}
                  </dt>
                  <dd className="mt-0.5 text-sm font-black tabular-nums">
                    ₹{guestRatePrice(slot, r)}
                    <span className="text-[10px] font-semibold text-muted-foreground">
                      /{r === "hourly" ? "hr" : r === "daily" ? "day" : "mo"}
                    </span>
                  </dd>
                </div>
              ))}
            </dl>

            <p className="mt-3 flex items-start gap-1.5 text-[11px] leading-relaxed text-muted-foreground">
              <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
              Exact address and entry details are shared with you after booking. The pin shows only
              the approximate area.
            </p>
          </section>

          <section
            aria-labelledby="guest-window-heading"
            className="rounded-2xl border border-border bg-card p-4 text-card-foreground"
          >
            <h2
              id="guest-window-heading"
              className="flex items-center gap-1.5 text-base font-black"
            >
              <CalendarClock className="h-4 w-4" aria-hidden />
              Choose your time
            </h2>
            <p className="mt-1 text-xs text-muted-foreground">
              View availability and your total before creating an account.
            </p>

            <form
              aria-label="Check availability for this space"
              onSubmit={(e) => {
                e.preventDefault();
                checkAvailability();
              }}
              className="mt-4 space-y-3"
            >
              <label className="block">
                <span className="block text-xs font-semibold text-muted-foreground">
                  When? Arrive
                </span>
                <input
                  type="datetime-local"
                  value={arrive}
                  onChange={(e) => {
                    setArrive(e.target.value);
                    setFormError(null);
                  }}
                  className="mt-1 min-h-11 w-full rounded-xl border border-input bg-background px-3 text-sm"
                />
              </label>

              <fieldset>
                <legend className="text-xs font-semibold text-muted-foreground">Rate</legend>
                <div className="mt-1 grid grid-cols-3 gap-2" role="group" aria-label="Rate type">
                  {RATES.map((r) => (
                    <button
                      key={r}
                      type="button"
                      onClick={() => chooseRate(r)}
                      aria-pressed={rate === r}
                      className={`min-h-11 rounded-xl border text-sm font-semibold transition-colors ${
                        rate === r
                          ? "border-primary bg-primary text-primary-foreground"
                          : "border-border bg-muted/50 text-foreground"
                      }`}
                    >
                      {guestRateLabel(r)}
                    </button>
                  ))}
                </div>
              </fieldset>

              <label className="block">
                <span className="block text-xs font-semibold text-muted-foreground">
                  {guestDurationLabel(rate)}
                </span>
                <input
                  type="number"
                  min={DURATION_LIMITS[rate].min}
                  max={DURATION_LIMITS[rate].max}
                  step={DURATION_LIMITS[rate].step}
                  inputMode="decimal"
                  value={Number.isFinite(length) ? length : ""}
                  onChange={(e) => {
                    setLength(Number(e.target.value));
                    setFormError(null);
                  }}
                  aria-invalid={!validation.ok && !formError ? true : undefined}
                  className="mt-1 min-h-11 w-full rounded-xl border border-input bg-background px-3 text-sm"
                />
                <span className="mt-1 block text-[11px] text-muted-foreground">
                  {rate === "hourly"
                    ? "0.5–24 hours, in 30-minute steps"
                    : rate === "daily"
                      ? "1–30 days"
                      : "1–12 months"}
                </span>
              </label>

              {formError ? (
                <p role="alert" className="text-xs font-semibold text-destructive">
                  {formError}
                </p>
              ) : helperText ? (
                <p role="alert" className="text-xs font-semibold text-destructive">
                  {helperText}
                </p>
              ) : null}

              <button
                type="submit"
                disabled={!validation.ok || checking}
                className="min-h-11 w-full rounded-xl border border-border bg-muted px-4 text-sm font-bold text-foreground disabled:opacity-60"
              >
                {checking ? "Checking availability…" : "Check availability"}
              </button>
            </form>

            {availability.isError ? (
              <p
                role="alert"
                className="mt-3 rounded-xl border border-destructive/40 bg-destructive/10 p-2.5 text-xs"
              >
                Couldn&apos;t check availability right now. You can continue and it will be
                confirmed at booking.
              </p>
            ) : fresh ? (
              <div
                role="status"
                aria-live="polite"
                className={`mt-3 rounded-xl border p-3 text-sm ${
                  result?.available
                    ? "border-success/50 bg-success/10"
                    : "border-destructive/40 bg-destructive/10"
                }`}
              >
                {result?.available ? (
                  <div className="flex items-center justify-between gap-2">
                    <span className="flex items-center gap-1.5 font-bold">
                      <Check className="h-4 w-4 text-success" aria-hidden />
                      Available for your time
                    </span>
                    <span className="font-black tabular-nums">₹{result.totalPrice} total</span>
                  </div>
                ) : (
                  <p className="flex items-center gap-1.5 font-bold">
                    <Clock className="h-4 w-4" aria-hidden />
                    {availabilityReason}
                  </p>
                )}
              </div>
            ) : null}
          </section>

          <section className="rounded-2xl border border-border bg-card p-4 text-card-foreground">
            <button
              type="button"
              onClick={continueToBook}
              disabled={busy || !validation.ok || unavailable}
              className="min-h-12 w-full rounded-2xl bg-primary px-4 text-sm font-bold text-primary-foreground shadow-lg shadow-primary/20 disabled:opacity-60"
            >
              {busy ? "Opening booking…" : "Continue to book"}
            </button>
            <p className="mt-2 text-center text-[11px] leading-relaxed text-muted-foreground">
              {continueNote}
            </p>
            <p className="mt-1 text-center text-[11px] text-muted-foreground">
              {signedIn
                ? "You're signed in — your time and duration carry into booking."
                : "You'll sign in only to confirm the booking. Payment happens after sign-in."}
            </p>
          </section>
        </main>
      )}
    </div>
  );
}
