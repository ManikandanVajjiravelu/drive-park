import { createFileRoute, Link } from "@tanstack/react-router";
import { ThemeQuickToggle } from "@/components/ThemeToggle";
import { useMySlots, useOwnerBookings } from "@/lib/queries";
import { FULL_FLAG_WINDOW_HOURS } from "@/lib/quote";
import { supabase } from "@/integrations/supabase/client";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import type { SupabaseClient } from "@supabase/supabase-js";
import { Plus, DollarSign, Pencil, Trash2, Clock, MapPin } from "lucide-react";
import { Skeleton } from "@/components/ui/skeleton";
import { EmptyState, ErrorState } from "@/components/ui/states";
import type { Database as AugmentedDatabase } from "@/types/supabase-augment";
import { LISTING_PROGRESS_LABELS, listingProgress } from "@/lib/owner-verification";

const augDb = supabase as unknown as SupabaseClient<AugmentedDatabase>;

export const Route = createFileRoute("/_authenticated/my-slots")({
  component: MySlots,
});

/** Card lift on pointer devices only; transform + shadow, never layout properties. */
const CARD_INTERACTION =
  "transition-[transform,box-shadow] duration-200 ease-out [@media(hover:hover)]:hover:-translate-y-1 [@media(hover:hover)]:hover:shadow-md motion-reduce:transition-none motion-reduce:hover:translate-y-0";

function MySlots() {
  const { data: slots = [], isLoading, isError, error, refetch } = useMySlots();
  const qc = useQueryClient();
  const { data: bookings = [] } = useOwnerBookings();
  const verification = useQuery({
    queryKey: ["my-verification"],
    queryFn: async () => {
      const { data, error } = await augDb.rpc("my_verification_status");
      if (error) throw error;
      return data;
    },
    retry: false,
  });
  // undefined while the RPC is loading or failed: the banner stays hidden and pending
  // listings wait for a known answer before showing a Waiting line.
  const ownerVerified =
    verification.isSuccess && verification.data ? verification.data.verified : undefined;
  const openCount = (slotId: string) =>
    bookings.filter(
      (b) => b.slot_id === slotId && (b.status === "upcoming" || b.status === "active"),
    ).length;

  async function toggle(id: string, current: "open" | "full") {
    const next = current === "open" ? "full" : "open";
    const { error } = await supabase.from("slots").update({ status: next }).eq("id", id);
    if (error) toast.error(error.message);
    else qc.invalidateQueries({ queryKey: ["my-slots"] });
  }

  async function remove(id: string, name: string) {
    const n = openCount(id);
    if (n > 0) {
      toast.error(
        `You have ${n} upcoming ${n === 1 ? "booking" : "bookings"}. Contact support to cancel them first.`,
      );
      return;
    }
    if (
      !confirm(
        `Delete "${name}"? Existing bookings are kept, but drivers won't see this slot anymore.`,
      )
    )
      return;
    // Safe archive first (won't fail even if reservations reference it).
    const { error } = await supabase
      .from("slots")
      .update({ archived: true, status: "full" })
      .eq("id", id);
    if (error) {
      toast.error(
        error.message.includes("upcoming or active bookings")
          ? "You have upcoming bookings. Contact support to cancel them first."
          : "Couldn't remove this slot. Please try again.",
      );
      return;
    }
    toast.success("Slot removed");
    qc.invalidateQueries({ queryKey: ["my-slots"] });
    qc.invalidateQueries({ queryKey: ["slots"] });
  }

  if (isLoading) return <OwnerSlotsSkeleton />;

  if (isError)
    return (
      <div className="pb-24">
        <SlotsHeader />
        <div className="px-4 py-6">
          <ErrorState
            title="Couldn't load your spaces"
            message={error instanceof Error ? error.message : null}
            onRetry={() => refetch()}
          />
        </div>
      </div>
    );

  const active = slots.filter((s) => !s.archived);
  const archived = slots.filter((s) => s.archived);

  function progressFor(approvalStatus: string | null | undefined) {
    if (approvalStatus === "approved") return "approved" as const;
    if (approvalStatus === "rejected") return "rejected" as const;
    if (typeof ownerVerified !== "boolean") return null;
    return listingProgress({ approvalStatus, ownerVerified });
  }

  return (
    <div className="pb-24">
      <SlotsHeader />
      {verification.isSuccess && verification.data?.verified === false && (
        <div className="mx-4 mt-4 rounded-2xl border border-border bg-card p-4 md:mx-8">
          <p className="text-sm font-bold">Verify your documents to get your spaces approved</p>
          <p className="mt-1 text-xs text-muted-foreground">
            Upload an ID proof and an ownership proof. Only Usop admins can see them.
          </p>
          <Link
            to="/verification"
            className="pressable mt-3 inline-flex min-h-11 items-center justify-center rounded-xl bg-primary px-4 text-xs font-bold text-primary-foreground"
          >
            Verify documents
          </Link>
        </div>
      )}
      <div className="grid grid-cols-1 gap-4 px-4 py-4 md:grid-cols-2 lg:grid-cols-3 lg:gap-6 lg:px-8 lg:py-6">
        {active.map((s) => (
          <div
            key={s.id}
            className={`h-full overflow-hidden rounded-2xl border border-border bg-card ${CARD_INTERACTION}`}
          >
            {s.photos[0] && <img src={s.photos[0]} className="w-full h-32 object-cover" alt="" />}
            <div className="p-3">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="font-bold tracking-tight truncate">{s.name}</div>
                  <div className="text-xs text-muted-foreground truncate">{s.approx_area}</div>
                </div>
                <ApprovalBadge status={s.approval_status} />
              </div>
              {(() => {
                const progress = progressFor(s.approval_status);
                if (!progress || progress === "rejected") return null;
                return (
                  <p
                    data-testid={`listing-progress-${s.id}`}
                    className="mt-1 text-xs font-semibold text-muted-foreground"
                  >
                    {LISTING_PROGRESS_LABELS[progress]}
                  </p>
                );
              })()}
              {s.approval_status === "rejected" && s.approval_note && (
                <p className="mt-1 text-xs text-destructive">Reason: {s.approval_note}</p>
              )}
              {(s.approval_status !== "approved" || !s.is_available) && (
                <p className="mt-2 rounded-lg bg-muted px-2 py-1 text-xs font-semibold">
                  Not visible to drivers
                  {s.approval_status === "pending" && " until Usop approves it"}
                  {s.approval_status === "approved" && !s.is_available && " (unavailable)"}
                </p>
              )}
              <div className="mt-3 flex items-center justify-between gap-2">
                <button
                  onClick={() => toggle(s.id, s.status)}
                  aria-pressed={s.status === "open"}
                  className={`pressable min-h-11 shrink-0 rounded-full px-3 text-xs font-bold transition-colors ${
                    s.status === "open"
                      ? "bg-primary text-primary-foreground"
                      : "bg-foreground text-background"
                  }`}
                >
                  {s.status === "open" ? "Accepting bookings" : "Marked full"}
                </button>
                {openCount(s.id) > 0 && (
                  <span className="text-xs font-semibold tabular-nums text-muted-foreground">
                    {openCount(s.id)} upcoming/active
                  </span>
                )}
              </div>
              <p className="mt-1 text-[11px] text-muted-foreground">
                Marking full blocks bookings that start within the next {FULL_FLAG_WINDOW_HOURS}{" "}
                hours. Later times stay bookable.
              </p>
              <div className="mt-2 flex flex-wrap items-baseline gap-x-1.5 text-xs text-muted-foreground">
                <span className="font-black tabular-nums text-primary">₹{s.hourly_rate}</span>
                <span>/hr</span>
                <span className="ml-1 font-bold tabular-nums text-foreground">₹{s.daily_rate}</span>
                <span>/day</span>
                <span className="ml-1 font-bold tabular-nums text-foreground">
                  ₹{s.monthly_rate}
                </span>
                <span>/mo</span>
              </div>
              <div className="mt-3 grid grid-cols-3 gap-2">
                <Link
                  to="/edit-slot/$id"
                  params={{ id: s.id }}
                  className="pressable flex min-h-11 items-center justify-center gap-1 rounded-xl border border-border text-xs font-semibold transition-colors [@media(hover:hover)]:hover:bg-muted"
                >
                  <Pencil className="w-3.5 h-3.5" />
                  Edit
                </Link>
                <Link
                  to="/availability/$id"
                  params={{ id: s.id }}
                  className="pressable flex min-h-11 items-center justify-center gap-1 rounded-xl border border-border text-xs font-semibold transition-colors [@media(hover:hover)]:hover:bg-muted"
                >
                  <Clock className="w-3.5 h-3.5" />
                  Hours
                </Link>
                <button
                  onClick={() => remove(s.id, s.name)}
                  className="pressable flex min-h-11 items-center justify-center gap-1 rounded-xl border border-destructive text-xs font-semibold text-destructive transition-colors [@media(hover:hover)]:hover:bg-destructive/10"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  Delete
                </button>
              </div>
            </div>
          </div>
        ))}
        {active.length === 0 && (
          <EmptyState
            className="lg:col-span-full"
            icon={MapPin}
            title="No spaces listed yet"
            description="List a driveway, garage or apartment bay and start earning from the hours it sits empty."
            action={
              <Link
                to="/add-slot"
                className="pressable inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-primary px-6 text-sm font-bold text-primary-foreground"
              >
                <Plus className="h-4 w-4" aria-hidden />
                List your space
              </Link>
            }
          />
        )}
        {archived.length > 0 && (
          <div className="pt-6 lg:col-span-full">
            <h2 className="mb-2 text-xs font-bold uppercase tracking-wider text-muted-foreground">
              Archived
            </h2>
            <div className="space-y-2">
              {archived.map((s) => (
                <div key={s.id} className="rounded-xl bg-muted p-3 text-sm opacity-70">
                  <div className="font-semibold tracking-tight truncate">{s.name}</div>
                  <div className="text-xs text-muted-foreground">{s.approx_area}</div>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

function SlotsHeader() {
  return (
    <div className="bg-[var(--surface-dark)] text-white px-5 pt-8 pb-4 flex items-center justify-between">
      <h1 className="text-2xl font-black tracking-tight">My Slots</h1>
      <div className="flex gap-2 items-center">
        <ThemeQuickToggle className="bg-white/10 text-white" />
        <Link
          aria-label="Earnings"
          to="/earnings"
          className="pressable rounded-full bg-white/10 text-white w-11 h-11 grid place-items-center"
        >
          <DollarSign className="w-5 h-5" />
        </Link>
        <Link
          aria-label="Add a slot"
          to="/add-slot"
          className="pressable rounded-full bg-primary text-primary-foreground w-11 h-11 grid place-items-center"
        >
          <Plus className="w-5 h-5" />
        </Link>
      </div>
    </div>
  );
}

/** Shimmer cards sized like the real ones so the swap does not jump. */
function OwnerSlotsSkeleton() {
  return (
    <div className="pb-24" role="status" aria-live="polite" aria-busy="true">
      <span className="sr-only">Loading your spaces…</span>
      <SlotsHeader />
      <div className="grid grid-cols-1 gap-4 px-4 py-4 md:grid-cols-2 lg:grid-cols-3 lg:gap-6 lg:px-8 lg:py-6">
        {[0, 1, 2].map((i) => (
          <div key={i} className="overflow-hidden rounded-2xl border border-border bg-card">
            <Skeleton className="h-32 w-full rounded-none" />
            <div className="space-y-3 p-3">
              <div className="space-y-2">
                <Skeleton className="h-4 w-2/3" />
                <Skeleton className="h-3 w-1/3" />
              </div>
              <Skeleton className="h-6 w-28 rounded-full" />
              <Skeleton className="h-11 w-full rounded-full" />
              <Skeleton className="h-3 w-3/4" />
              <Skeleton className="h-3 w-1/2" />
              <div className="grid grid-cols-3 gap-2">
                {[0, 1, 2].map((j) => (
                  <Skeleton key={j} className="h-11 rounded-xl" />
                ))}
              </div>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

function ApprovalBadge({ status }: { status: string | null | undefined }) {
  const map: Record<string, [string, string]> = {
    pending: ["Pending review", "bg-accent text-accent-foreground"],
    approved: ["Approved", "bg-success text-success-foreground"],
    rejected: ["Rejected", "bg-destructive text-destructive-foreground"],
  };
  const [text, cls] = map[status ?? "pending"] ?? map.pending;
  return <span className={`shrink-0 text-xs font-bold px-3 py-1 rounded-full ${cls}`}>{text}</span>;
}
