import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useEffect } from "react";
import { supabase } from "@/integrations/supabase/client";
import { MapPin, Zap, IndianRupee, ShieldCheck } from "lucide-react";
import heroImg from "@/assets/parking-hero.jpg";
import heroImgTall from "@/assets/parking-hero-tall.jpg";
import heroImgWide from "@/assets/parking-hero-wide.jpg";
import { ThemeQuickToggle } from "@/components/ThemeToggle";

export const Route = createFileRoute("/")({
  component: Landing,
});

function Landing() {
  const navigate = useNavigate();

  // Runs after the landing has painted, so signed-in visitors are redirected without
  // the page blocking on the session check (and SSR renders the real landing content).
  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => {
      if (data.session) navigate({ to: "/home" });
    });
  }, [navigate]);

  return (
    <div className="mobile-shell">
      <div className="relative h-[62vh] min-h-[480px] overflow-hidden">
        <picture>
          <source media="(min-width: 1024px)" srcSet={heroImgWide} />
          <source media="(min-width: 768px)" srcSet={heroImg} />
          <img
            src={heroImgTall}
            alt=""
            className="absolute inset-0 w-full h-full object-cover"
            width={1024}
            height={1920}
          />
        </picture>
        <div className="absolute inset-0 hero-scrim" />
        <div className="relative z-10 flex flex-col h-full px-6 pt-10 pb-8 text-[color:var(--on-dark)]">
          <div className="flex items-center gap-2 hero-text-shadow">
            <div className="w-9 h-9 rounded-xl bg-accent grid place-items-center text-accent-foreground font-black shadow-lg">
              U
            </div>
            <span className="text-lg font-black tracking-tight text-[color:var(--on-dark)]">
              Usop
            </span>
            <ThemeQuickToggle className="ml-auto bg-[color:var(--on-dark-control)] text-[color:var(--on-dark)] backdrop-blur" />
          </div>

          <div className="mt-auto hero-text-shadow">
            <span className="chip chip-amber mb-4 shadow-md">India&apos;s parking marketplace</span>
            <h1 className="text-[2.6rem] leading-[1.05] font-black text-[color:var(--on-dark)]">
              Your space.
              <br />
              <span className="text-accent">Your spot.</span>
              <span className="sr-only"> — Usop, India's parking marketplace</span>
            </h1>
            <p className="mt-3 text-[color:var(--on-dark)] text-[15px] max-w-xs">
              Book parking in seconds — or list your driveway and earn every month.
            </p>
          </div>
        </div>
      </div>

      <div className="px-5 -mt-8 relative z-20">
        <h2 className="sr-only">Usop in numbers</h2>
        <div className="card-elevated grid grid-cols-3 divide-x divide-border p-1">
          <Stat icon={<Zap className="w-4 h-4" />} value="10 sec" label="Booking" />
          <Stat icon={<ShieldCheck className="w-4 h-4" />} value="Approved" label="Listings" />
          <Stat icon={<IndianRupee className="w-4 h-4" />} value="₹0 fees" label="For drivers" />
        </div>
      </div>

      <div className="px-6 pt-8 space-y-3">
        <h2 className="sr-only">Why use Usop</h2>
        <Feature
          icon={<MapPin className="w-5 h-5" />}
          title="Live nearby spots"
          desc="See what's open right now on the map."
        />
        <Feature
          icon={<Zap className="w-5 h-5" />}
          title="Instant QR entry"
          desc="Reserve and show the QR at the gate."
        />
        <Feature
          icon={<IndianRupee className="w-5 h-5" />}
          title="Rent your space"
          desc="Turn your driveway into monthly income."
        />
      </div>

      <div className="px-6 pt-6 pb-8 space-y-3">
        <Link
          to="/park"
          className="block w-full rounded-2xl bg-primary py-4 text-center font-bold text-primary-foreground shadow-lg shadow-primary/25"
        >
          Find parking — no account needed
        </Link>
        <Link
          to="/auth"
          search={{ mode: "signup", next: "/add-slot" }}
          className="block w-full rounded-2xl border-2 border-foreground/10 py-4 text-center font-semibold"
        >
          List your parking space
        </Link>
        <Link
          to="/auth"
          search={{ mode: "signin" }}
          className="block w-full rounded-2xl border-2 border-foreground/10 py-4 text-center font-semibold"
        >
          I already have an account
        </Link>
        <div className="flex items-center justify-center gap-4 pt-2 text-xs font-semibold text-muted-foreground">
          <Link to="/privacy" className="underline underline-offset-2">
            Privacy Policy
          </Link>
          <span aria-hidden>·</span>
          <Link to="/terms" className="underline underline-offset-2">
            Terms of Service
          </Link>
        </div>
      </div>
    </div>
  );
}

function Stat({ icon, value, label }: { icon: React.ReactNode; value: string; label: string }) {
  return (
    <div className="px-3 py-3 text-center">
      <div className="flex items-center justify-center gap-1 text-foreground">
        {icon}
        <span className="font-black text-sm">{value}</span>
      </div>
      <div className="text-[10px] font-semibold text-muted-foreground uppercase tracking-wider mt-0.5">
        {label}
      </div>
    </div>
  );
}

function Feature({ icon, title, desc }: { icon: React.ReactNode; title: string; desc: string }) {
  return (
    <div className="flex items-start gap-3 rounded-2xl bg-muted p-4">
      <div className="shrink-0 w-10 h-10 rounded-xl bg-primary grid place-items-center text-primary-foreground">
        {icon}
      </div>
      <div className="min-w-0">
        <div className="font-semibold">{title}</div>
        <div className="text-sm text-muted-foreground">{desc}</div>
      </div>
    </div>
  );
}
