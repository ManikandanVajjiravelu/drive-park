import { RouteError, RouteNotFound } from "@/components/RouteError";
import { useServerFn } from "@tanstack/react-start";
import { endSessionFn, extendBookingFn, cancelBookingFn } from "@/lib/bookings.functions";
import { saveParkingNoteFn } from "@/lib/arrival.functions";
import { PARKING_NOTE_MAX, canEditParkingNote } from "@/lib/arrival-window";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useState, useEffect, useRef } from "react";
import { useMyReservations } from "@/lib/queries";
import { supabase } from "@/integrations/supabase/client";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import {
  Phone,
  Navigation2,
  MapPin,
  ShieldCheck,
  Receipt,
  X,
  Printer,
  Pencil,
  Car,
  CalendarOff,
  MessageCircle,
  Star,
} from "lucide-react";
import { POLICY_META } from "@/lib/amenities";
import { billedAmount } from "@/lib/money";
import { cancellationRefundShare } from "@/lib/refund-policy";
import { disputeStage, isHeldOpen, ownerMinutesLeft } from "@/lib/disputes-window";
import { PayNowButton } from "@/components/PayNowButton";
import { BookAgainButton } from "@/components/BookAgainButton";
import { ArrivalActions } from "@/components/ArrivalActions";
import { SlideToConfirm } from "@/components/SlideToConfirm";
import { EntryPassButton } from "@/components/EntryPassButton";
import { Skeleton } from "@/components/ui/skeleton";
import { EmptyState, ErrorState } from "@/components/ui/states";
import type { Reservation, Slot } from "@/lib/queries";

type ReservationWithSlot = Reservation & { slot: Slot | null };

export const Route = createFileRoute("/_authenticated/reservations")({
  component: MyReservations,
  errorComponent: RouteError,
  notFoundComponent: RouteNotFound,
});

function useCountdown(end: string) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  const ms = Math.max(0, new Date(end).getTime() - now);
  const h = Math.floor(ms / 3600e3);
  const m = Math.floor((ms % 3600e3) / 60e3);
  const s = Math.floor((ms % 60e3) / 1000);
  return `${h}h ${m}m ${s}s`;
}

function MyReservations() {
  const { data: reservations = [], isLoading, isError, error, refetch } = useMyReservations();
  const qc = useQueryClient();
  const [reviewing, setReviewing] = useState<{ slotId: string; reservationId: string } | null>(
    null,
  );
  const [receipt, setReceipt] = useState<ReservationWithSlot | null>(null);
  const endSessionServer = useServerFn(endSessionFn);
  const extendServer = useServerFn(extendBookingFn);
  const cancelServer = useServerFn(cancelBookingFn);
  // One end-session at a time: the slide and the fallback button share this lock, so a
  // double tap (or two rows) can never send two requests.
  const [endingId, setEndingId] = useState<string | null>(null);

  // A disputed booking is still a live session (the driver is standing at the space), so it
  // stays in Active — with a red badge — instead of disappearing from every section.
  const active = reservations.filter((r) => r.status === "active" || r.status === "disputed");
  const upcoming = reservations.filter((r) => r.status === "upcoming");
  const past = reservations.filter((r) => r.status === "completed" || r.status === "cancelled");

  /**
   * `options.confirm` is used only by the one-tap fallback: a completed slide is already a
   * deliberate act and must not double-confirm. Server errors keep their exact messages —
   * unpaid or unsettled sessions are refused by endSession server-side, not pre-empted here.
   */
  async function endSession(r: ReservationWithSlot, options?: { confirm?: boolean }) {
    if (options?.confirm && !confirm("End session now? You'll be charged only for the time used."))
      return;
    if (endingId) return;
    setEndingId(r.id);
    try {
      const res = await endSessionServer({ data: { reservationId: r.id } });
      toast.success(
        res.refund > 0
          ? `Session ended · charged ₹${res.finalPrice} · ₹${res.refund} refund on its way`
          : `Session ended · charged ₹${res.finalPrice}`,
      );
      qc.invalidateQueries({ queryKey: ["my-reservations"] });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not end session");
    } finally {
      setEndingId(null);
    }
  }

  async function extend(r: ReservationWithSlot, minutes: number) {
    try {
      const res = await extendServer({ data: { reservationId: r.id, minutes } });
      toast.success(
        res.needsPayment
          ? `Pay ₹${res.extraCost} within 15 min to confirm +${minutes} min`
          : `+${minutes} min · ₹${res.extraCost}`,
      );
      qc.invalidateQueries({ queryKey: ["my-reservations"] });
      qc.invalidateQueries({ queryKey: ["reservation-payment", r.id] });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not extend");
    }
  }

  async function cancel(id: string, slot: Slot | null, startTime: string) {
    const policy = (slot?.cancellation_policy ?? "moderate") as "flexible" | "moderate" | "strict";
    const r0 = reservations.find((x) => x.id === id);
    const share = cancellationRefundShare(policy, startTime, Date.now(), r0?.created_at);
    const msg =
      share === 1
        ? `Cancel this booking? You'll get a full refund (${POLICY_META[policy].label} policy).`
        : share > 0
          ? `Cancel this booking? You'll get a ${Math.round(share * 100)}% refund (${POLICY_META[policy].label} policy).`
          : `Cancel this booking? No refund per ${POLICY_META[policy].label} policy (${POLICY_META[policy].hoursBefore}h notice required).`;
    if (!confirm(msg)) return;
    let error: string | null = null;
    let refunded = 0;
    try {
      refunded = (await cancelServer({ data: { reservationId: id } })).refund;
    } catch (e) {
      error = e instanceof Error ? e.message : "Could not cancel";
    }
    if (error) toast.error(error);
    else {
      toast.success(refunded > 0 ? `Cancelled — ₹${refunded} refund on its way` : "Cancelled");
      qc.invalidateQueries({ queryKey: ["my-reservations"] });
    }
  }

  if (isLoading)
    return (
      <div className="pb-24" role="status" aria-live="polite" aria-busy="true">
        <span className="sr-only">Loading your bookings…</span>
        <BookingsHeader />
        <div className="space-y-6 px-4 py-5 lg:mx-auto lg:max-w-6xl lg:px-8 lg:py-8">
          <Skeleton className="h-3 w-20" />
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:gap-6">
            {[0, 1, 2].map((i) => (
              <BookingCardSkeleton key={i} />
            ))}
          </div>
        </div>
      </div>
    );
  if (isError)
    return (
      <div className="pb-24">
        <BookingsHeader />
        <div className="px-4 py-6">
          <ErrorState
            title="Couldn't load your bookings"
            message={error instanceof Error ? error.message : null}
            onRetry={() => refetch()}
          />
        </div>
      </div>
    );

  return (
    <div className="pb-24">
      <BookingsHeader />
      <div className="space-y-8 px-4 py-5 lg:mx-auto lg:max-w-6xl lg:px-8 lg:py-8">
        {active.length > 0 && (
          <Section title="Active">
            {active.map((r) => (
              <ActiveCard
                key={r.id}
                r={r}
                ending={endingId === r.id}
                onEnd={endSession}
                onEndFallback={(reservation) => endSession(reservation, { confirm: true })}
                onExtend={extend}
              />
            ))}
          </Section>
        )}
        {upcoming.length > 0 && (
          <Section title="Upcoming">
            {upcoming.map((r) => (
              <UpcomingCard key={r.id} r={r} onCancel={cancel} />
            ))}
          </Section>
        )}
        {past.length > 0 && (
          <Section
            title="Past"
            gridClassName="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3 lg:gap-6"
          >
            {past.map((r) => (
              <div
                key={r.id}
                className="h-full rounded-2xl border border-border bg-card p-5 transition-[transform,box-shadow] duration-200 ease-out lg:p-6 [@media(hover:hover)]:hover:-translate-y-1 [@media(hover:hover)]:hover:shadow-md motion-reduce:transition-none motion-reduce:hover:translate-y-0"
              >
                <div className="font-bold tracking-tight">{r.slot?.name ?? "Slot"}</div>
                <div className="text-xs text-muted-foreground">
                  {new Date(r.start_time).toLocaleString()} ·{" "}
                  <span className="font-bold tabular-nums text-foreground">₹{billedAmount(r)}</span>
                </div>
                {r.vehicle_plate && (
                  <div className="mt-1 text-[11px] flex items-center gap-1 text-muted-foreground">
                    <Car className="w-3 h-3" />
                    {r.vehicle_plate}
                  </div>
                )}
                <div className="mt-3 flex flex-wrap gap-2">
                  {r.status === "completed" && new Date(r.end_time).getTime() <= Date.now() && (
                    <button
                      onClick={() => setReviewing({ slotId: r.slot_id, reservationId: r.id })}
                      className="pressable flex min-h-11 items-center gap-1 rounded-lg bg-primary px-3.5 text-xs font-semibold text-primary-foreground"
                    >
                      <Star className="h-3 w-3" />
                      Leave review
                    </button>
                  )}
                  <button
                    onClick={() => setReceipt(r as ReservationWithSlot)}
                    className="pressable flex min-h-11 items-center gap-1 rounded-lg border border-border px-3.5 text-xs font-semibold"
                  >
                    <Receipt className="h-3 w-3" />
                    Receipt
                  </button>
                  <BookAgainButton
                    reservation={r}
                    className="pressable flex min-h-11 items-center gap-1 rounded-lg border border-primary px-3.5 text-xs font-semibold text-primary"
                  />
                </div>
              </div>
            ))}
          </Section>
        )}
        {reservations.length === 0 && (
          <EmptyState
            icon={CalendarOff}
            title="No bookings yet"
            description="Your active, upcoming and past parking sessions will appear here."
            action={
              <Link
                to="/map"
                className="pressable inline-flex min-h-11 items-center justify-center rounded-xl bg-primary px-6 text-sm font-bold text-primary-foreground"
              >
                Find parking
              </Link>
            }
          />
        )}
      </div>
      {reviewing && (
        <ReviewModal
          slotId={reviewing.slotId}
          reservationId={reviewing.reservationId}
          onClose={() => setReviewing(null)}
        />
      )}
      {receipt && <ReceiptModal r={receipt} onClose={() => setReceipt(null)} />}
    </div>
  );
}

/** Shared so loading, error and loaded states never disagree about the page's h1. */
function BookingsHeader() {
  return (
    <div className="bg-[var(--surface-dark)] text-white px-5 pt-8 pb-4">
      <h1 className="text-2xl font-black tracking-tight">My Bookings</h1>
    </div>
  );
}

/** Mirrors UpcomingCard closely enough that the swap does not shift layout. */
function BookingCardSkeleton() {
  return (
    <div className="rounded-2xl border border-border bg-card p-5 lg:p-6">
      <Skeleton className="h-5 w-2/3" />
      <Skeleton className="mt-2 h-3 w-1/2" />
      <Skeleton className="mt-3 h-4 w-24" />
      <Skeleton className="mt-3 h-3 w-full" />
      <Skeleton className="mt-4 h-11 w-full rounded-xl" />
      <div className="mt-2 grid grid-cols-2 gap-2">
        <Skeleton className="h-11 rounded-xl" />
        <Skeleton className="h-11 rounded-xl" />
      </div>
    </div>
  );
}

function Section({
  title,
  children,
  gridClassName = "grid grid-cols-1 gap-4 md:grid-cols-2 lg:gap-6",
}: {
  title: string;
  children: React.ReactNode;
  gridClassName?: string;
}) {
  return (
    <div>
      <h2 className="mb-3 text-[11px] font-bold uppercase tracking-[0.08em] text-muted-foreground">
        {title}
      </h2>
      <div className={gridClassName}>{children}</div>
    </div>
  );
}

function ActiveCard({
  r,
  ending,
  onEnd,
  onEndFallback,
  onExtend,
}: {
  r: ReservationWithSlot;
  ending: boolean;
  onEnd: (r: ReservationWithSlot) => void;
  onEndFallback: (r: ReservationWithSlot) => void;
  onExtend: (r: ReservationWithSlot, minutes: number) => void;
}) {
  const remaining = useCountdown(r.end_time);
  // While a "Can't Park" report is open the countdown is the wrong thing to show: the driver was
  // promised a refund unless the host fixes it, so say whose turn it is instead.
  const stage = disputeStage(r);
  const slot = r.slot;
  if (!slot) return null;
  return (
    <div className="h-full rounded-2xl bg-primary/10 border-2 border-primary p-4 transition-[transform,box-shadow] duration-200 ease-out lg:p-6 [@media(hover:hover)]:hover:-translate-y-1 [@media(hover:hover)]:hover:shadow-md motion-reduce:transition-none motion-reduce:hover:translate-y-0">
      <div className="flex items-start justify-between">
        <div className="min-w-0">
          <div className="font-bold">
            {slot.name}
            {r.status === "disputed" && (
              <span className="ml-2 align-middle rounded-full bg-destructive px-2 py-0.5 text-[10px] font-bold uppercase text-destructive-foreground">
                Issue open
              </span>
            )}
          </div>
          <div className="text-xs flex items-center gap-1 text-muted-foreground">
            <MapPin className="w-3 h-3" />
            {slot.full_address}
          </div>
          {r.vehicle_plate && (
            <div className="mt-1 text-[11px] flex items-center gap-1 font-semibold">
              <Car className="w-3 h-3" />
              {r.vehicle_plate}
            </div>
          )}
        </div>
        <div className="text-right shrink-0">
          {stage === "none" ? (
            <>
              <div className="text-[10px] uppercase text-muted-foreground">Ends in</div>
              <div className="font-mono font-bold text-sm">{remaining}</div>
            </>
          ) : (
            <>
              <div className="text-[10px] uppercase text-muted-foreground">
                {stage === "owner" ? "Host has" : "With Usop"}
              </div>
              <div className="font-mono font-bold text-sm">
                {stage === "owner" && r.pending_issue
                  ? `${ownerMinutesLeft(r.pending_issue)} min`
                  : "Refund review"}
              </div>
            </>
          )}
        </div>
      </div>
      {stage !== "none" && isHeldOpen(r) && (
        <p className="mt-2 text-[11px] font-semibold text-destructive">
          Your session has ended. We&apos;re holding this booking open until the report is sorted
          out.
        </p>
      )}
      <ParkingNote r={r} />
      {slot.access_instructions && (
        <div className="mt-2 text-xs bg-background/60 border border-border rounded-lg p-2">
          {slot.access_instructions}
        </div>
      )}
      <div className="mt-3">
        <ArrivalActions reservation={r} />
      </div>
      <div className="mt-2">
        <EntryPassButton
          reservationId={r.id}
          className="flex min-h-11 w-full items-center justify-center gap-1 rounded-xl border border-primary text-xs font-semibold text-primary"
        />
      </div>
      <div className="mt-3 grid grid-cols-3 gap-2">
        <HostCall ownerId={slot.owner_id} />
        <Link
          to="/messages/$reservationId"
          params={{ reservationId: r.id }}
          className="rounded-xl bg-foreground text-background py-2 text-xs font-semibold flex items-center justify-center gap-1"
        >
          <MessageCircle className="w-3.5 h-3.5" />
          Message
        </Link>
        {/* Only the unlocked address: `get_slots_private` supplies it for a fully paid
            booking, so its presence is the entitlement check. Never fall back to the
            coordinates — they are approximate when the RPC declined. */}
        {slot.full_address && (
          <a
            href={`https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(slot.full_address)}`}
            target="_blank"
            rel="noreferrer"
            className="rounded-xl bg-foreground text-background py-2 text-xs font-semibold flex items-center justify-center gap-1"
          >
            <Navigation2 className="w-3.5 h-3.5" />
            Route
          </a>
        )}
      </div>
      <div className="mt-2 grid grid-cols-3 gap-2">
        <button
          onClick={() => onExtend(r, 15)}
          className="rounded-xl border border-border py-2 text-xs font-semibold"
        >
          +15 min
        </button>
        <button
          onClick={() => onExtend(r, 30)}
          className="rounded-xl border border-border py-2 text-xs font-semibold"
        >
          +30 min
        </button>
        <button
          onClick={() => onExtend(r, 60)}
          className="rounded-xl border border-border py-2 text-xs font-semibold"
        >
          +1 hr
        </button>
      </div>
      <SlideToConfirm
        className="mt-2"
        label="Slide to end session"
        hint="Prorated · charged only for the time used"
        busy={ending}
        onConfirm={() => onEnd(r)}
        onFallback={() => onEndFallback(r)}
      />
      {r.pending_extension && new Date(r.pending_extension.expires_at).getTime() > Date.now() ? (
        <PayNowButton reservationId={r.id} amount={0} slotName={slot.name} />
      ) : null}
    </div>
  );
}

/**
 * "Find my car": the driver's own note about where the car is left. Prominent once saved
 * (it is what they read on the way back), a small form when it isn't. The edit window
 * comes from arrival-window.ts so the form and saveParkingNoteFn can never disagree.
 */
function ParkingNote({ r }: { r: ReservationWithSlot }) {
  const qc = useQueryClient();
  const save = useServerFn(saveParkingNoteFn);
  const saved = (r.parking_notes ?? "").trim();
  const [value, setValue] = useState(saved);
  const [editing, setEditing] = useState(saved.length === 0);
  const [busy, setBusy] = useState(false);

  // Follow the server unless the driver is mid-edit: a background refetch must not wipe
  // what they are typing.
  useEffect(() => {
    if (!editing) setValue(saved);
  }, [saved, editing]);

  async function submit(note: string) {
    setBusy(true);
    try {
      const res = await save({ data: { reservationId: r.id, note } });
      toast.success(res.parkingNotes ? "Parking note saved" : "Parking note cleared");
      setEditing(!res.parkingNotes);
      qc.invalidateQueries({ queryKey: ["my-reservations"] });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not save your note");
    } finally {
      setBusy(false);
    }
  }

  // Session over: still show the note (it is where the car is), just no longer editable.
  if (!canEditParkingNote(r)) {
    if (!saved) return null;
    return (
      <div className="mt-2 flex items-center gap-1.5 text-xs font-bold">
        <Car className="w-3.5 h-3.5" />
        {saved}
      </div>
    );
  }

  if (saved && !editing) {
    return (
      <div className="mt-2 flex items-start justify-between gap-2 rounded-xl border-2 border-primary bg-card px-3 py-2">
        <div className="min-w-0">
          <div className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
            My parking spot
          </div>
          <div className="flex items-center gap-1.5 text-sm font-bold">
            <Car className="w-4 h-4 shrink-0" />
            <span className="truncate">{saved}</span>
          </div>
        </div>
        <button
          type="button"
          onClick={() => setEditing(true)}
          className="shrink-0 rounded-lg border border-border px-2 py-1 text-[11px] font-semibold flex items-center gap-1"
        >
          <Pencil className="w-3 h-3" />
          Edit
        </button>
      </div>
    );
  }

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (!busy) void submit(value.trim());
      }}
      className="mt-2"
    >
      <label
        htmlFor={`parking-note-${r.id}`}
        className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground flex items-center gap-1"
      >
        <Car className="w-3 h-3" />
        Find my car
      </label>
      <div className="mt-1 flex gap-2">
        <input
          id={`parking-note-${r.id}`}
          value={value}
          onChange={(e) => setValue(e.target.value.slice(0, PARKING_NOTE_MAX))}
          maxLength={PARKING_NOTE_MAX}
          placeholder="Level B2, Pillar 14"
          className="min-w-0 flex-1 rounded-lg border border-border bg-background px-2 py-1.5 text-xs"
        />
        <button
          type="submit"
          disabled={busy || value.trim() === saved}
          className="shrink-0 rounded-lg bg-primary px-3 py-1.5 text-xs font-bold text-primary-foreground disabled:opacity-50"
        >
          {busy ? "…" : "Save"}
        </button>
      </div>
      {saved && (
        <button
          type="button"
          disabled={busy}
          onClick={() => void submit("")}
          className="mt-1 text-[11px] font-semibold text-muted-foreground underline"
        >
          Remove note
        </button>
      )}
    </form>
  );
}

function HostCall({ ownerId }: { ownerId: string }) {
  const [phone, setPhone] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    supabase
      .from("profiles")
      .select("phone")
      .eq("user_id", ownerId)
      .maybeSingle()
      .then(({ data }) => {
        if (!cancelled) setPhone(data?.phone ?? null);
      });
    return () => {
      cancelled = true;
    };
  }, [ownerId]);
  return (
    <a
      href={phone ? `tel:${phone}` : undefined}
      className={`rounded-xl bg-foreground text-background py-2 text-xs font-semibold flex items-center justify-center gap-1 ${!phone ? "opacity-50 pointer-events-none" : ""}`}
    >
      <Phone className="w-3.5 h-3.5" />
      Call
    </a>
  );
}

function UpcomingCard({
  r,
  onCancel,
}: {
  r: ReservationWithSlot;
  onCancel: (id: string, slot: Slot | null, start: string) => void;
}) {
  const slot = r.slot;
  const policy = (slot?.cancellation_policy ?? "moderate") as "flexible" | "moderate" | "strict";
  const share = cancellationRefundShare(policy, r.start_time, Date.now(), r.created_at);
  return (
    <div className="h-full rounded-2xl border border-border bg-card p-5 transition-[transform,box-shadow] duration-200 ease-out [@media(hover:hover)]:hover:-translate-y-1 [@media(hover:hover)]:hover:shadow-md motion-reduce:transition-none motion-reduce:hover:translate-y-0 lg:p-6">
      <div className="font-bold tracking-tight">{slot?.name}</div>
      <div className="text-xs text-muted-foreground">{new Date(r.start_time).toLocaleString()}</div>
      <div className="mt-1 text-sm font-black tabular-nums text-primary">
        ₹{r.total_price}
        <span className="ml-1 text-xs font-semibold capitalize text-muted-foreground">
          {r.rate_type}
        </span>
      </div>
      {r.vehicle_plate && (
        <div className="mt-1 text-[11px] flex items-center gap-1 text-muted-foreground">
          <Car className="w-3 h-3" />
          {r.vehicle_plate}
        </div>
      )}
      <div className="mt-2 flex items-center gap-1 text-[11px] text-muted-foreground">
        <ShieldCheck className="w-3 h-3" />
        <span className="capitalize">{POLICY_META[policy].label}</span> ·{" "}
        {share === 1
          ? "Full refund if cancelled now"
          : share > 0
            ? `${Math.round(share * 100)}% refund if cancelled now`
            : "No refund if cancelled now"}
      </div>
      <div className="mt-3">
        <ArrivalActions reservation={r} showAccessInstructions />
      </div>
      <div className="mt-2">
        <EntryPassButton
          reservationId={r.id}
          className="flex min-h-11 w-full items-center justify-center gap-1 rounded-xl border border-primary text-xs font-semibold text-primary"
        />
      </div>
      <div className="mt-3 grid grid-cols-2 gap-2">
        <Link
          to="/messages/$reservationId"
          params={{ reservationId: r.id }}
          className="pressable flex min-h-11 items-center justify-center gap-1 rounded-xl bg-foreground px-3 text-xs font-semibold text-background"
        >
          <MessageCircle className="h-3.5 w-3.5" />
          Message host
        </Link>
        <button
          onClick={() => onCancel(r.id, slot, r.start_time)}
          className="pressable flex min-h-11 items-center justify-center rounded-xl border border-destructive px-3 text-xs font-semibold text-destructive"
        >
          Cancel
        </button>
      </div>
      <PayNowButton
        reservationId={r.id}
        amount={Number(r.total_price)}
        slotName={slot?.name ?? "Parking slot"}
      />
    </div>
  );
}

function ReceiptModal({ r, onClose }: { r: ReservationWithSlot; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  function printReceipt() {
    const html = ref.current?.innerHTML ?? "";
    const w = window.open("", "_blank", "width=420,height=640");
    if (!w) return;
    w.document.write(
      `<html><head><title>Receipt ${r.id.slice(0, 8)}</title><style>body{font-family:system-ui;padding:24px;color:#111}h1{margin:0 0 8px}hr{border:0;border-top:1px dashed #999;margin:12px 0}dl{display:grid;grid-template-columns:auto 1fr;gap:6px 12px;font-size:14px}dt{color:#666}strong{font-size:20px}</style></head><body>${html}</body></html>`,
    );
    w.document.close();
    w.focus();
    setTimeout(() => w.print(), 100);
  }
  return (
    <div className="fixed inset-0 bg-black/60 grid place-items-center z-50 p-4" onClick={onClose}>
      <div
        className="bg-card rounded-2xl w-full max-w-sm max-h-[90vh] overflow-y-auto"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-5 pt-4">
          <h3 className="font-black text-lg">Receipt</h3>
          <button
            onClick={onClose}
            className="w-8 h-8 grid place-items-center rounded-full bg-muted"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        <div ref={ref} className="px-5 py-3 text-sm">
          <h1 className="text-lg font-black">Usop Parking</h1>
          <div className="text-xs text-muted-foreground">
            Receipt #{r.id.slice(0, 8).toUpperCase()}
          </div>
          <hr className="my-3 border-dashed border-border" />
          <dl className="grid grid-cols-[auto,1fr] gap-y-1.5 gap-x-3">
            <dt className="text-muted-foreground">Slot</dt>
            <dd className="font-semibold">{r.slot?.name ?? "—"}</dd>
            <dt className="text-muted-foreground">Address</dt>
            <dd>{r.slot?.full_address ?? r.slot?.approx_area ?? "—"}</dd>
            <dt className="text-muted-foreground">Vehicle</dt>
            <dd className="font-mono">{r.vehicle_plate ?? "—"}</dd>
            <dt className="text-muted-foreground">Start</dt>
            <dd>{new Date(r.start_time).toLocaleString()}</dd>
            <dt className="text-muted-foreground">End</dt>
            <dd>{new Date(r.end_time).toLocaleString()}</dd>
            <dt className="text-muted-foreground">Rate</dt>
            <dd className="capitalize">{r.rate_type}</dd>
            <dt className="text-muted-foreground">Status</dt>
            <dd className="capitalize">{r.status}</dd>
          </dl>
          <hr className="my-3 border-dashed border-border" />
          <div className="flex items-baseline justify-between">
            <span className="text-muted-foreground">Total paid</span>
            <strong className="text-xl font-black">₹{billedAmount(r)}</strong>
            {billedAmount(r) !== Number(r.total_price) && (
              <div className="text-xs text-muted-foreground">
                Charged ₹{r.total_price} · refund ₹
                {(Number(r.total_price) - billedAmount(r)).toFixed(2)}
              </div>
            )}
          </div>
          <div className="mt-4 text-[10px] text-muted-foreground text-center">
            Thank you for parking with Usop
          </div>
        </div>
        <div className="px-5 pb-5">
          <button
            onClick={printReceipt}
            className="w-full rounded-xl bg-primary py-2.5 font-bold text-primary-foreground flex items-center justify-center gap-2"
          >
            <Printer className="w-4 h-4" />
            Print / Save PDF
          </button>
        </div>
      </div>
    </div>
  );
}

function ReviewModal({
  slotId,
  reservationId,
  onClose,
}: {
  slotId: string;
  reservationId: string;
  onClose: () => void;
}) {
  const [rating, setRating] = useState(5);
  const [comment, setComment] = useState("");
  const [busy, setBusy] = useState(false);
  const qc = useQueryClient();

  async function submit() {
    setBusy(true);
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) {
      setBusy(false);
      return;
    }
    const { error } = await supabase.from("reviews").insert({
      slot_id: slotId,
      driver_id: user.id,
      rating,
      comment: comment.trim(),
      reservation_id: reservationId,
    });
    setBusy(false);
    if (error) {
      if (error.code === "23505") toast.error("You've already reviewed this booking.");
      else toast.error(error.message);
    } else {
      toast.success("Review posted");
      qc.invalidateQueries({ queryKey: ["reviews", slotId] });
      qc.invalidateQueries({ queryKey: ["slot", slotId] });
      onClose();
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 grid place-items-center bg-[var(--surface-dark)]/70 p-4 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="review-title"
        className="w-full max-w-sm rounded-2xl bg-card p-6"
        onClick={(e) => e.stopPropagation()}
      >
        <h3 id="review-title" className="text-lg font-bold">
          Rate this spot
        </h3>
        <div className="my-3 flex gap-1" role="group" aria-label="Rating">
          {[1, 2, 3, 4, 5].map((n) => (
            <button
              key={n}
              onClick={() => setRating(n)}
              aria-label={`${n} star${n > 1 ? "s" : ""}`}
              aria-pressed={n <= rating}
              className={`pressable grid min-h-11 min-w-11 place-items-center rounded-xl text-3xl ${
                n <= rating ? "text-primary" : "text-muted-foreground"
              }`}
            >
              ★
            </button>
          ))}
        </div>
        <textarea
          value={comment}
          onChange={(e) => setComment(e.target.value)}
          maxLength={500}
          placeholder="Optional comment"
          className="w-full border border-input rounded-xl p-3 text-sm"
        />
        <div className="mt-3 flex gap-2">
          <button
            onClick={onClose}
            className="pressable min-h-11 flex-1 rounded-xl border border-border text-sm font-semibold"
          >
            Cancel
          </button>
          <button
            disabled={busy}
            onClick={submit}
            className="pressable min-h-11 flex-1 rounded-xl bg-primary text-sm font-bold text-primary-foreground disabled:opacity-60"
          >
            {busy ? "…" : "Post"}
          </button>
        </div>
      </div>
    </div>
  );
}
