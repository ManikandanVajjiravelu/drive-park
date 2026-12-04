import { createFileRoute, Link, redirect } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { supabase } from "@/integrations/supabase/client";
import { useMySlots } from "@/lib/queries";
import { RouteError, RouteNotFound } from "@/components/RouteError";
import { ThemeQuickToggle } from "@/components/ThemeToggle";
import {
  COMPARABLE_RADIUS_KM,
  MIN_COMPARABLES,
  haversineKm,
  listingQuality,
  medianHourly,
  type ListingGap,
} from "@/lib/map-helpers";
import { BarChart3, RefreshCw } from "lucide-react";

/** One aggregate row per owner slot. Never another host's id, name or coordinates. */
type DemandSlot = {
  slotId: string;
  /** Comparables within 1 km, or null when fewer than MIN_COMPARABLES exist. */
  medianHourly: number | null;
  comparableCount: number;
  bookingCount: number;
  score: number;
  gaps: ListingGap[];
};

type DemandOverview = {
  slots: DemandSlot[];
  radiusKm: number;
  minComparables: number;
  generatedAt: string;
};

const MAX_OWNER_SLOTS = 50;
/** PostgREST page size; the peer read is paged so a busy city is not truncated. */
const PEER_PAGE = 1000;

type PeerRow = { id: string; hourly_rate: number; lat: number | null; lng: number | null };

/**
 * Owner-only aggregates for the demand view.
 *
 * Reads every comparable space with the admin client (exact coordinates are needed for
 * the 1 km radius) and returns medians and counts only. No peer id, name, address or
 * coordinate ever leaves this handler, and a median is suppressed below the minimum
 * sample size. Listing visibility is not touched — the score is advice.
 */
const getDemandOverview = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<DemandOverview> => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

    const { data: profile, error: profileError } = await supabaseAdmin
      .from("profiles")
      .select("role")
      .eq("user_id", context.userId)
      .maybeSingle();
    if (profileError) throw new Error("Could not load your profile");
    // Defence in depth: the route redirects drivers, and the handler refuses them too.
    if (profile?.role !== "landowner") throw new Error("Only hosts can see demand");

    const { data: mine, error: slotsError } = await supabaseAdmin
      .from("slots")
      .select(
        "id, hourly_rate, photos, access_instructions, height_limit_cm, lat, lng, archived, approval_status, is_available, created_at",
      )
      .eq("owner_id", context.userId)
      .eq("archived", false)
      .order("created_at", { ascending: true })
      .limit(MAX_OWNER_SLOTS);
    if (slotsError) throw new Error("Could not load your spaces");

    const ownSlots = mine ?? [];
    if (ownSlots.length === 0) {
      return {
        slots: [],
        radiusKm: COMPARABLE_RADIUS_KM,
        minComparables: MIN_COMPARABLES,
        generatedAt: new Date().toISOString(),
      };
    }
    const slotIds = ownSlots.map((slot) => slot.id);

    // Comparable supply: other hosts' approved spaces, read only to compute a radius
    // median. Ids and exact positions are discarded inside this handler.
    const peers: PeerRow[] = [];
    for (let from = 0; ; from += PEER_PAGE) {
      const { data, error } = await supabaseAdmin
        .from("slots")
        .select("id, hourly_rate, lat, lng")
        .eq("archived", false)
        .eq("approval_status", "approved")
        .eq("is_available", true)
        .neq("owner_id", context.userId)
        .order("id")
        .range(from, from + PEER_PAGE - 1);
      if (error) throw new Error("Could not load nearby spaces");
      const page = (data ?? []) as PeerRow[];
      peers.push(...page);
      if (page.length < PEER_PAGE) break;
    }

    const { data: reservationRows } = await supabaseAdmin
      .from("reservations")
      .select("slot_id")
      .in("slot_id", slotIds)
      .neq("status", "cancelled");
    const { data: reviewRows } = await supabaseAdmin
      .from("reviews")
      .select("slot_id")
      .in("slot_id", slotIds);

    // Opening-hours freshness. updated_at arrives with migration 0019; before it is
    // applied the schedule's created_at is the best available signal.
    const availabilityAt = new Map<string, string | null>();
    const fresh = await supabaseAdmin
      .from("slot_availability")
      .select("slot_id, updated_at")
      .in("slot_id", slotIds);
    if (!fresh.error) {
      for (const row of fresh.data ?? []) {
        const at = row.updated_at ?? null;
        const previous = availabilityAt.get(row.slot_id);
        if (!previous || (at && at > previous)) availabilityAt.set(row.slot_id, at);
      }
    } else {
      const legacy = await supabaseAdmin
        .from("slot_availability")
        .select("slot_id, created_at")
        .in("slot_id", slotIds);
      for (const row of legacy.data ?? []) {
        const at = row.created_at ?? null;
        const previous = availabilityAt.get(row.slot_id);
        if (!previous || (at && at > previous)) availabilityAt.set(row.slot_id, at);
      }
    }

    const bookingCounts = new Map<string, number>();
    for (const row of reservationRows ?? [])
      bookingCounts.set(row.slot_id, (bookingCounts.get(row.slot_id) ?? 0) + 1);
    const reviewCounts = new Map<string, number>();
    for (const row of reviewRows ?? [])
      reviewCounts.set(row.slot_id, (reviewCounts.get(row.slot_id) ?? 0) + 1);

    const slots: DemandSlot[] = ownSlots.map((slot) => {
      const point = { lat: Number(slot.lat), lng: Number(slot.lng) };
      const comparables: number[] = [];
      for (const peer of peers) {
        if (peer.lat == null || peer.lng == null) continue;
        const metres = haversineKm(point, { lat: Number(peer.lat), lng: Number(peer.lng) }) * 1000;
        if (metres > COMPARABLE_RADIUS_KM * 1000) continue;
        const rate = Number(peer.hourly_rate);
        if (Number.isFinite(rate) && rate > 0) comparables.push(rate);
      }
      const quality = listingQuality({
        photos: slot.photos ?? [],
        accessInstructions: slot.access_instructions,
        heightLimitCm: slot.height_limit_cm,
        reviews: reviewCounts.get(slot.id) ?? 0,
        availabilityUpdatedAt: availabilityAt.get(slot.id) ?? null,
      });
      return {
        slotId: slot.id,
        medianHourly: comparables.length >= MIN_COMPARABLES ? medianHourly(comparables) : null,
        comparableCount: comparables.length,
        bookingCount: bookingCounts.get(slot.id) ?? 0,
        score: quality.score,
        gaps: quality.gaps,
      };
    });

    return {
      slots,
      radiusKm: COMPARABLE_RADIUS_KM,
      minComparables: MIN_COMPARABLES,
      generatedAt: new Date().toISOString(),
    };
  });

export const Route = createFileRoute("/_authenticated/demand")({
  beforeLoad: async () => {
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) throw redirect({ to: "/auth" });
    const { data: profile } = await supabase
      .from("profiles")
      .select("role")
      .eq("user_id", user.id)
      .maybeSingle();
    // The route itself is guarded, not only the tab: drivers never render this page.
    if (profile?.role !== "landowner") throw redirect({ to: "/map" });
  },
  component: DemandPage,
  errorComponent: RouteError,
  notFoundComponent: RouteNotFound,
});

const FIELD_FIX: Record<string, string> = {
  photos: "photos",
  access_instructions: "access instructions",
  height_limit_cm: "height limit",
  reviews: "reviews",
  slot_availability: "availability",
};

/**
 * Exported on purpose: TanStack's route code-splitter copies unexported components into a
 * virtual module, which would move the server function above into a shared module too.
 * Keeping the component in this file keeps the admin-client handler on the server and the
 * RPC stub with the component. The cost is one bundle-size advisory at build time.
 */
export function DemandPage() {
  const { data: mySlots = [] } = useMySlots();
  const names = new Map(mySlots.map((slot) => [slot.id, slot.name]));
  const demand = useQuery({
    queryKey: ["owner-demand"],
    queryFn: () => getDemandOverview(),
    staleTime: 5 * 60_000,
  });
  const overview = demand.data;

  return (
    <div className="pb-24">
      <div className="bg-[var(--surface-dark)] text-white px-5 pt-8 pb-5 flex items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-black">Demand</h1>
          <p className="mt-1 text-xs text-white/70">
            What drivers pay around your spaces, and what to fix.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={() => demand.refetch()}
            aria-label="Refresh demand"
            className="w-10 h-10 grid place-items-center rounded-full bg-white/10"
          >
            <RefreshCw className={`w-4 h-4 ${demand.isFetching ? "animate-spin" : ""}`} />
          </button>
          <ThemeQuickToggle className="bg-white/10 text-white" />
        </div>
      </div>

      <div className="px-4 py-4 space-y-3">
        <p className="text-[11px] text-muted-foreground">
          Medians and counts only. No other host's space, price or address is shown, and a median
          stays hidden until {overview?.minComparables ?? MIN_COMPARABLES} spaces are within{" "}
          {overview?.radiusKm ?? COMPARABLE_RADIUS_KM} km.
        </p>

        {demand.isLoading && (
          <div className="space-y-3" aria-hidden>
            {[0, 1].map((i) => (
              <div key={i} className="h-40 rounded-2xl bg-muted animate-pulse" />
            ))}
          </div>
        )}

        {demand.isError && (
          <div role="alert" className="rounded-2xl border border-destructive/40 p-4 text-sm">
            <p className="font-semibold">Couldn't load demand.</p>
            <p className="mt-1 text-muted-foreground">
              {(demand.error as Error)?.message ?? "Please try again."}
            </p>
            <button
              onClick={() => demand.refetch()}
              className="mt-3 min-h-11 rounded-xl bg-primary px-4 font-bold text-primary-foreground"
            >
              Retry
            </button>
          </div>
        )}

        {overview && overview.slots.length === 0 && (
          <div className="text-center py-12">
            <BarChart3 className="w-8 h-8 mx-auto text-muted-foreground" aria-hidden />
            <p className="mt-3 text-sm text-muted-foreground">
              Add a space to see how it compares with the market.
            </p>
            <Link
              to="/add-slot"
              className="mt-4 inline-block rounded-2xl bg-primary px-6 py-3 font-bold text-primary-foreground"
            >
              Add your first space
            </Link>
          </div>
        )}

        {(overview?.slots ?? []).map((row) => (
          <DemandCard key={row.slotId} row={row} name={names.get(row.slotId) ?? "Your space"} />
        ))}
      </div>
    </div>
  );
}

function DemandCard({ row, name }: { row: DemandSlot; name: string }) {
  const score = Math.round(row.score);
  return (
    <section className="rounded-2xl border border-border bg-card p-4" aria-label={name}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="font-bold truncate">{name}</h2>
          <p className="mt-0.5 text-xs text-muted-foreground">
            {row.bookingCount} {row.bookingCount === 1 ? "booking" : "bookings"} ·{" "}
            {row.comparableCount} comparable {row.comparableCount === 1 ? "space" : "spaces"}
          </p>
        </div>
        <div className="text-right shrink-0">
          <div className="text-2xl font-black">{score}</div>
          <div className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
            score /100
          </div>
        </div>
      </div>

      <div
        role="img"
        aria-label={`Listing score ${score} out of 100`}
        className="mt-2 h-2 w-full overflow-hidden rounded-full bg-muted"
      >
        <div className="h-2 rounded-full bg-primary" style={{ width: `${score}%` }} />
      </div>

      <p className="mt-3 text-sm">
        {row.medianHourly == null ? (
          <span className="text-muted-foreground">
            Median hidden — not enough nearby spaces yet ({row.comparableCount} found,{" "}
            {MIN_COMPARABLES} needed).
          </span>
        ) : (
          <>
            Nearby median <span className="font-black">₹{row.medianHourly}/hr</span>{" "}
            <span className="text-muted-foreground">
              · {row.comparableCount} spaces within {COMPARABLE_RADIUS_KM} km
            </span>
          </>
        )}
      </p>

      {row.gaps.length > 0 ? (
        <ul className="mt-3 space-y-1.5 text-xs">
          {row.gaps.map((gap) => (
            <li key={gap.key}>
              {gap.key === "availability" ? (
                <Link
                  to="/availability/$id"
                  params={{ id: row.slotId }}
                  className="flex items-center justify-between gap-2 rounded-xl border border-border px-3 py-2 font-semibold"
                >
                  <span>{gap.label}</span>
                  <span className="text-primary">Update hours →</span>
                </Link>
              ) : gap.key === "reviews" ? (
                <Link
                  to="/slot/$id"
                  params={{ id: row.slotId }}
                  className="flex items-center justify-between gap-2 rounded-xl border border-border px-3 py-2 font-semibold"
                >
                  <span>{gap.label}</span>
                  <span className="text-primary">See your listing →</span>
                </Link>
              ) : (
                <Link
                  to="/edit-slot/$id"
                  params={{ id: row.slotId }}
                  hash={gap.field}
                  className="flex items-center justify-between gap-2 rounded-xl border border-border px-3 py-2 font-semibold"
                >
                  <span>{gap.label}</span>
                  <span className="text-primary">Fix {FIELD_FIX[gap.field] ?? "listing"} →</span>
                </Link>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-3 rounded-xl bg-muted px-3 py-2 text-xs font-semibold">
          Nothing to fix — photos, access, height limit, reviews and hours are all set.
        </p>
      )}
    </section>
  );
}
