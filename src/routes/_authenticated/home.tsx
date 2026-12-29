import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useEffect } from "react";
import {
  CalendarDays,
  ChevronRight,
  Heart,
  Map as MapIcon,
  MapPin,
  Search,
  Star,
  User,
} from "lucide-react";
import { useProfile } from "@/lib/queries";
import { parseGuestWindowSearch } from "@/lib/guest-booking";
import { listPublicSlotsFn } from "@/lib/public-slots.functions";
import type { PublicSlot } from "@/lib/public-slots";
import { VerifiedHostBadge } from "@/components/VerifiedHostBadge";
import { TyreLoader } from "@/components/TyreLoader";
import { Card } from "@/components/ui/card";
import { Chip } from "@/components/ui/chip";

export const Route = createFileRoute("/_authenticated/home")({
  component: Home,
});

const EMPTY_STATE = "We're onboarding hosts in Anna Nagar — check back soon.";

const QUICK_ACTIONS = [
  {
    label: "Search nearby",
    to: "/park",
    icon: Search,
    description: "Find a space and check prices",
  },
  {
    label: "Saved spaces",
    to: "/saved",
    icon: Heart,
    description: "Your shortlisted spaces",
  },
  {
    label: "My bookings",
    to: "/reservations",
    icon: CalendarDays,
    description: "Your upcoming and past bookings",
  },
  {
    label: "Open map",
    to: "/map",
    icon: MapIcon,
    description: "Explore spaces on the map",
  },
] as const;

function Home() {
  const { data: profile, isLoading } = useProfile();
  const navigate = useNavigate();
  const runSlots = useServerFn(listPublicSlotsFn);
  const isDriver = profile?.role === "driver";

  const slotsQuery = useQuery({
    queryKey: ["home-public-slots"],
    queryFn: () => runSlots({ data: { limit: 6 } }),
    enabled: isDriver,
    staleTime: 60_000,
    retry: false,
  });

  // Owners keep their existing home redirect; the driver home is the new dashboard.
  useEffect(() => {
    if (profile && !isDriver) navigate({ to: "/my-slots", replace: true });
  }, [profile, isDriver, navigate]);

  if (isLoading || !profile || !isDriver) {
    return (
      <div className="flex min-h-[60vh] items-center justify-center p-5">
        <TyreLoader variant="card" />
      </div>
    );
  }

  const slots = slotsQuery.data ?? [];

  return (
    <div className="pb-24">
      <section className="relative overflow-hidden rounded-b-[2rem] bg-primary px-5 pb-8 pt-7 text-primary-foreground">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -right-10 -top-12 h-40 w-40 rounded-full bg-accent/20 blur-2xl"
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -bottom-16 left-8 h-36 w-36 rounded-full border-[1.5rem] border-primary-foreground/10"
        />
        <div className="relative flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="text-[11px] font-bold uppercase tracking-[0.18em] text-primary-foreground/70">
              Usop driver
            </p>
            <h1 className="mt-1.5 text-3xl font-black leading-tight tracking-tight">
              Hi, let&apos;s find parking
            </h1>
            <p className="mt-2 max-w-[17rem] text-sm leading-relaxed text-primary-foreground/80">
              Pick a space near you and keep your plans moving.
            </p>
          </div>
          <Link
            to="/profile"
            aria-label="Open your account"
            className="grid h-11 w-11 shrink-0 place-items-center rounded-full border border-primary-foreground/20 bg-primary-foreground/10 text-primary-foreground transition active:scale-95 motion-reduce:transition-none motion-reduce:active:scale-100"
          >
            <User className="h-5 w-5" aria-hidden />
          </Link>
        </div>
      </section>

      <main className="space-y-6 px-4 pt-5">
        <section aria-label="Quick actions">
          <h2 className="sr-only">Quick actions</h2>
          <div className="grid gap-2.5">
            {QUICK_ACTIONS.map(({ label, to, icon: Icon, description }) => (
              <Link
                key={to}
                to={to}
                className="group flex min-h-[4.25rem] items-center gap-3 rounded-[var(--radius-card)] border border-border bg-card p-3.5 text-card-foreground shadow-sm transition hover:border-primary/30 hover:bg-secondary/40 active:scale-[0.99] motion-reduce:transition-none motion-reduce:active:scale-100"
              >
                <span className="grid h-11 w-11 shrink-0 place-items-center rounded-[var(--radius-control)] bg-secondary text-primary">
                  <Icon className="h-5 w-5" aria-hidden />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-bold">{label}</span>
                  <span className="block text-xs text-muted-foreground">{description}</span>
                </span>
                <ChevronRight
                  className="h-4 w-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5 motion-reduce:transition-none"
                  aria-hidden
                />
              </Link>
            ))}
          </div>
        </section>

        <section aria-labelledby="nearby-heading">
          <div className="mb-3 flex items-end justify-between gap-2">
            <div>
              <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-primary">
                Nearby
              </p>
              <h2 id="nearby-heading" className="text-xl font-black tracking-tight">
                Spaces near you
              </h2>
            </div>
            <Link
              to="/park"
              className="inline-flex min-h-11 items-center text-xs font-bold text-primary underline-offset-4 hover:underline"
            >
              See all
            </Link>
          </div>

          {slotsQuery.isPending ? (
            <TyreLoader variant="card" />
          ) : slotsQuery.isError ? (
            <Card className="p-5">
              <p className="text-sm font-semibold">We couldn&apos;t load nearby spaces.</p>
              <p className="mt-1 text-xs text-muted-foreground">
                Check your connection and try again, or browse the public map.
              </p>
              <div className="mt-3 flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => slotsQuery.refetch()}
                  className="min-h-11 rounded-[var(--radius-control)] bg-primary px-4 text-xs font-bold text-primary-foreground"
                >
                  Try again
                </button>
                <Link
                  to="/park"
                  className="inline-flex min-h-11 items-center rounded-[var(--radius-control)] border border-border px-4 text-xs font-semibold"
                >
                  Browse spaces
                </Link>
              </div>
            </Card>
          ) : slots.length === 0 ? (
            <Card className="flex flex-col items-center px-5 py-7 text-center">
              <span className="grid h-14 w-14 place-items-center rounded-full bg-secondary text-primary">
                <MapPin className="h-6 w-6" aria-hidden />
              </span>
              <p className="mt-3 max-w-xs text-sm font-semibold leading-relaxed">{EMPTY_STATE}</p>
              <Link
                to="/park"
                className="mt-3 inline-flex min-h-11 items-center rounded-[var(--radius-control)] border border-border px-4 text-xs font-bold text-primary"
              >
                Find parking
              </Link>
            </Card>
          ) : (
            <div className="grid gap-3 sm:grid-cols-2">
              {slots.map((slot) => (
                <HomeSpaceCard key={slot.id} slot={slot} />
              ))}
            </div>
          )}
        </section>
      </main>
    </div>
  );
}

function HomeSpaceCard({ slot }: { slot: PublicSlot }) {
  return (
    <Card className="overflow-hidden transition hover:border-primary/30">
      <Link
        to="/park/$id"
        params={{ id: slot.id }}
        search={parseGuestWindowSearch({}, Date.now())}
        className="block p-4"
      >
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <h3 className="truncate text-sm font-bold">{slot.name}</h3>
            <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
              <span className="inline-flex items-center gap-1">
                <MapPin className="h-3.5 w-3.5" aria-hidden />
                {slot.approx_area}
              </span>
              {slot.rating > 0 ? (
                <span
                  className="inline-flex items-center gap-1 font-semibold text-foreground"
                  aria-label={`Rated ${slot.rating.toFixed(1)} out of 5`}
                >
                  <Star className="h-3.5 w-3.5 fill-current text-accent" aria-hidden />
                  {slot.rating.toFixed(1)}
                </span>
              ) : null}
            </p>
          </div>
          <VerifiedHostBadge verifiedHost={slot.verifiedHost} />
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-1.5">
          <Chip variant="accent">₹{slot.hourly_rate}/hr</Chip>
          <Chip>₹{slot.monthly_rate}/mo</Chip>
          {slot.slot_type === "ev" ? <Chip variant="outline">EV</Chip> : null}
          {slot.covered ? <Chip variant="outline">Covered</Chip> : null}
          {slot.cctv ? <Chip variant="outline">CCTV</Chip> : null}
        </div>
      </Link>
    </Card>
  );
}
