import { createFileRoute, useNavigate, Link } from "@tanstack/react-router";
import { useState, useEffect } from "react";
import { useProfile, useNotifications } from "@/lib/queries";
import { supabase } from "@/integrations/supabase/client";
import { ValidatedField } from "@/components/ValidatedField";
import {
  nameSchema,
  phoneSchema,
  formatName,
  formatDigits,
  normalizePhone,
  validate,
} from "@/lib/validation";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import {
  Bell,
  Car,
  ChevronDown,
  ChevronRight,
  Heart,
  Languages,
  LifeBuoy,
  LogOut,
  Monitor,
  ShieldCheck,
  User,
} from "lucide-react";
import { ThemeToggle } from "@/components/ThemeToggle";
import { VerifiedHostBadge } from "@/components/VerifiedHostBadge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { ErrorState } from "@/components/ui/states";

export const Route = createFileRoute("/_authenticated/profile")({
  component: ProfilePage,
});

function ProfilePage() {
  const { data: profile, isLoading, isError, refetch } = useProfile();
  const { data: notifs = [] } = useNotifications();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [profileOpen, setProfileOpen] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (profile) {
      setName(profile.name);
      setPhone(normalizePhone(profile.phone));
    }
  }, [profile]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const {
        data: { user },
      } = await supabase.auth.getUser();
      if (!user) return;
      const channel = supabase
        .channel("profile-notifs")
        .on(
          "postgres_changes",
          { event: "*", schema: "public", table: "notifications", filter: `user_id=eq.${user.id}` },
          () => qc.invalidateQueries({ queryKey: ["notifications"] }),
        )
        .subscribe();
      if (cancelled) supabase.removeChannel(channel);
      return () => supabase.removeChannel(channel);
    })();
    return () => {
      cancelled = true;
    };
  }, [qc]);

  async function save() {
    setSaving(true);
    const { error } = await supabase.from("profiles").update({ name, phone }).eq("id", profile!.id);
    if (error) toast.error(error.message);
    else toast.success("Saved");
    setSaving(false);
  }

  async function signOut() {
    await supabase.auth.signOut();
    navigate({ to: "/auth", replace: true });
  }

  if (isLoading) return <ProfileSkeleton />;

  if (isError || !profile)
    return (
      <div className="pb-24">
        <div className="bg-[var(--surface-dark)] px-5 pt-8 pb-6 text-[color:var(--on-dark)]">
          <h1 className="text-2xl font-black tracking-tight">Your account</h1>
        </div>
        <div className="px-4 py-6">
          <ErrorState
            title="Couldn't load your account"
            message="Your details didn't load. Check your connection and try again."
            onRetry={() => refetch()}
          />
        </div>
      </div>
    );

  const unread = notifs.filter((n) => !n.read).length;
  const vs = profile.verification_status;
  const saveDisabled =
    saving || validate(nameSchema, name) !== null || validate(phoneSchema, phone) !== null;

  return (
    <div className="pb-24">
      <header className="bg-[var(--surface-dark)] px-5 pb-6 pt-8 text-[color:var(--on-dark)]">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="text-[11px] font-bold uppercase tracking-[0.18em] text-[color:var(--on-dark-muted)]">
              Account
            </p>
            <h1 className="mt-1 text-2xl font-black tracking-tight">Your account</h1>
            <p className="mt-1 truncate text-sm text-[color:var(--on-dark-muted)]">
              {profile.name}
            </p>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <span className="rounded-[var(--radius-pill)] bg-primary px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-primary-foreground">
                {profile.role}
              </span>
              {profile.verified && <VerifiedHostBadge verifiedHost={profile.verified} />}
            </div>
          </div>
          <Link
            to="/notifications"
            aria-label={unread > 0 ? `Notifications, ${unread} unread` : "Notifications"}
            className="relative grid h-11 w-11 shrink-0 place-items-center rounded-full bg-[color:var(--on-dark-control)] text-[color:var(--on-dark)]"
          >
            <Bell className="h-5 w-5" aria-hidden />
            {unread > 0 && (
              <span className="absolute -right-1 -top-1 grid h-[18px] min-w-[18px] place-items-center rounded-full bg-accent px-1 text-[10px] font-black text-accent-foreground">
                {unread > 9 ? "9+" : unread}
              </span>
            )}
          </Link>
        </div>
      </header>

      <div className="space-y-4 px-4 py-5">
        <section
          aria-label="Profile"
          className="overflow-hidden rounded-[var(--radius-card)] border border-border bg-card text-card-foreground shadow-sm"
        >
          <button
            type="button"
            onClick={() => setProfileOpen((open) => !open)}
            aria-expanded={profileOpen}
            aria-controls="profile-details"
            className="flex min-h-12 w-full items-center justify-between gap-3 px-4 py-3.5 text-left transition-colors [@media(hover:hover)]:hover:bg-muted/60"
          >
            <span className="flex min-w-0 items-center gap-2.5">
              <span className="grid h-9 w-9 shrink-0 place-items-center rounded-[var(--radius-control)] bg-secondary text-primary">
                <User className="h-4 w-4" aria-hidden />
              </span>
              <span className="min-w-0">
                <span className="block text-sm font-bold">View profile</span>
                <span className="block text-xs text-muted-foreground">Name and phone number</span>
              </span>
            </span>
            <ChevronDown
              className={`h-4 w-4 shrink-0 text-muted-foreground transition-transform duration-200 motion-reduce:transition-none ${profileOpen ? "rotate-180" : ""}`}
              aria-hidden
            />
          </button>
          <div
            id="profile-details"
            hidden={!profileOpen}
            className="space-y-4 border-t border-border px-4 pb-4 pt-4"
          >
            <ValidatedField
              label="Name"
              value={name}
              onChange={setName}
              schema={nameSchema}
              format={formatName}
            />
            <ValidatedField
              label="Phone"
              type="tel"
              inputMode="numeric"
              value={phone}
              onChange={(v) => setPhone(formatDigits(v, 10))}
              formatOnBlur={(v) => formatDigits(v, 10)}
              schema={phoneSchema}
            />
            <Button type="button" onClick={save} disabled={saveDisabled} className="w-full">
              {saving ? "Saving…" : "Save"}
            </Button>
          </div>
        </section>

        {profile.role === "landowner" && (
          <section
            aria-labelledby="host-verification-heading"
            className="rounded-[var(--radius-card)] border border-border bg-card p-4 text-card-foreground shadow-sm"
          >
            <h2
              id="host-verification-heading"
              className="flex items-center gap-2 text-sm font-bold"
            >
              <ShieldCheck className="h-4 w-4 text-primary" aria-hidden />
              Host verification
            </h2>
            {profile.verified ? (
              <p className="mt-2 flex flex-wrap items-center gap-1.5 text-sm text-muted-foreground">
                <VerifiedHostBadge verifiedHost={profile.verified} />
                Your documents are approved. The badge is shown on your spaces.
              </p>
            ) : (
              <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                {vs === "pending"
                  ? "Your documents are under review — we'll notify you."
                  : vs === "rejected"
                    ? "Your last document was rejected — see the reason and upload a new file."
                    : "Upload your ID proof and ownership proof to get the Verified host badge. Verified hosts get a badge on every space."}
              </p>
            )}
            {!profile.verified && (
              <Link
                to="/verification"
                className="mt-3 inline-flex min-h-11 w-full items-center justify-center rounded-[var(--radius-control)] bg-primary px-4 text-sm font-bold text-primary-foreground"
              >
                {vs === "pending" ? "View verification status" : "Verify your documents"}
              </Link>
            )}
          </section>
        )}

        <section aria-labelledby="account-links-heading">
          <h2 id="account-links-heading" className="sr-only">
            Account and support
          </h2>
          <div className="divide-y divide-border overflow-hidden rounded-[var(--radius-card)] border border-border bg-card text-card-foreground shadow-sm">
            <Row to="/vehicles" icon={<Car className="h-4 w-4" aria-hidden />} label="Vehicles" />
            {profile.role === "driver" && (
              <Row
                to="/saved"
                icon={<Heart className="h-4 w-4" aria-hidden />}
                label="Saved spaces"
              />
            )}
            <Row
              to="/help"
              icon={<LifeBuoy className="h-4 w-4" aria-hidden />}
              label="Help & support"
            />
          </div>
        </section>

        <section
          aria-labelledby="preferences-heading"
          className="overflow-hidden rounded-[var(--radius-card)] border border-border bg-card text-card-foreground shadow-sm"
        >
          <h2 id="preferences-heading" className="sr-only">
            Preferences
          </h2>
          <div className="border-b border-border px-4 py-4">
            <div className="flex items-start gap-2.5">
              <span className="grid h-9 w-9 shrink-0 place-items-center rounded-[var(--radius-control)] bg-secondary text-primary">
                <Monitor className="h-4 w-4" aria-hidden />
              </span>
              <div className="min-w-0 flex-1">
                <p className="text-sm font-bold">System theme</p>
                <p className="text-xs text-muted-foreground">Light, dark or follow this device</p>
              </div>
            </div>
            <div className="mt-3">
              <ThemeToggle />
            </div>
          </div>
          <div className="px-4 py-4">
            <div className="flex items-start gap-2.5">
              <span className="grid h-9 w-9 shrink-0 place-items-center rounded-[var(--radius-control)] bg-secondary text-primary">
                <Languages className="h-4 w-4" aria-hidden />
              </span>
              <div className="min-w-0 flex-1">
                <p className="text-sm font-bold">Language</p>
                <p className="text-xs text-muted-foreground">Choose the language for Usop</p>
              </div>
            </div>
            <div role="radiogroup" aria-label="Language" className="mt-3 grid grid-cols-2 gap-2">
              <button
                type="button"
                role="radio"
                aria-checked="true"
                aria-disabled="true"
                disabled
                className="flex min-h-11 items-center justify-between gap-2 rounded-[var(--radius-control)] border border-primary bg-secondary px-3 text-sm font-semibold text-primary opacity-100"
              >
                English
                <span className="text-[10px] font-bold uppercase tracking-wide text-primary">
                  Active
                </span>
              </button>
              <button
                type="button"
                role="radio"
                aria-checked="false"
                aria-disabled="true"
                disabled
                className="flex min-h-11 cursor-not-allowed flex-col items-start justify-center rounded-[var(--radius-control)] border border-border bg-muted/40 px-3 text-left text-sm font-semibold text-muted-foreground opacity-80"
              >
                Tamil
                <span className="text-[10px] font-semibold">Coming soon</span>
              </button>
            </div>
          </div>
        </section>

        <button
          type="button"
          onClick={signOut}
          className="pressable flex min-h-11 w-full items-center justify-center gap-2 rounded-[var(--radius-control)] border border-destructive bg-transparent py-3 font-semibold text-destructive"
        >
          <LogOut className="h-4 w-4" aria-hidden />
          Sign out
        </button>
      </div>
    </div>
  );
}

function Row({
  to,
  icon,
  label,
}: {
  to: "/vehicles" | "/saved" | "/help";
  icon: React.ReactNode;
  label: string;
}) {
  return (
    <Link
      to={to}
      className="flex min-h-12 w-full items-center justify-between gap-3 px-4 py-3 text-sm font-semibold transition-colors [@media(hover:hover)]:hover:bg-muted/60 active:bg-muted"
    >
      <span className="flex items-center gap-2.5">
        <span className="grid h-9 w-9 place-items-center rounded-[var(--radius-control)] bg-secondary text-primary">
          {icon}
        </span>
        {label}
      </span>
      <ChevronRight className="h-4 w-4 text-muted-foreground" aria-hidden />
    </Link>
  );
}

/** Header + cards shimmer, sized like the real account page. */
function ProfileSkeleton() {
  return (
    <div className="pb-24" role="status" aria-live="polite" aria-busy="true">
      <span className="sr-only">Loading your account…</span>
      <div className="bg-[var(--surface-dark)] px-5 pb-6 pt-8">
        <div className="flex items-start justify-between">
          <div className="space-y-3">
            <Skeleton className="h-7 w-28 bg-[color:var(--on-dark-control)]" />
            <Skeleton className="h-5 w-24 rounded-full bg-[color:var(--on-dark-control)]" />
          </div>
          <Skeleton className="h-11 w-11 rounded-full bg-[color:var(--on-dark-control)]" />
        </div>
      </div>
      <div className="space-y-4 px-4 py-5">
        <Skeleton className="h-16 w-full rounded-[var(--radius-card)]" />
        <Skeleton className="h-14 w-full rounded-[var(--radius-card)]" />
        <Skeleton className="h-14 w-full rounded-[var(--radius-card)]" />
        <Skeleton className="h-36 w-full rounded-[var(--radius-card)]" />
        <Skeleton className="h-12 w-full rounded-[var(--radius-control)]" />
      </div>
    </div>
  );
}
