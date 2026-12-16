import { createFileRoute } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Clock3, ShieldAlert, ShieldCheck, ShieldX } from "lucide-react";
import { RouteError, RouteNotFound } from "@/components/RouteError";
import { scanPassLookup, type ScanPassResult } from "@/lib/scan.functions";

export const Route = createFileRoute("/scan/$token")({
  head: () => ({
    meta: [{ title: "Entry pass · Usop" }, { name: "robots", content: "noindex, nofollow" }],
  }),
  component: ScanPage,
  errorComponent: RouteError,
  notFoundComponent: RouteNotFound,
});

const IST = "Asia/Kolkata";

function when(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleString("en-IN", {
    timeZone: IST,
    weekday: "short",
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}

function clock(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleTimeString("en-IN", {
    timeZone: IST,
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}

/**
 * Public guard page: no login, no app install. The signed pass in the URL is the credential;
 * this page renders only what someone standing at the gate needs and nothing that identifies
 * the driver beyond a first name and the plate.
 */
function ScanPage() {
  const { token } = Route.useParams();
  const lookup = useServerFn(scanPassLookup);
  const check = useQuery({
    queryKey: ["scan-pass", token],
    queryFn: () => lookup({ data: { token } }),
    retry: false,
    staleTime: 30_000,
    refetchOnWindowFocus: false,
  });

  return (
    <main className="mx-auto min-h-dvh w-full max-w-md bg-background px-4 pb-10">
      <header className="bg-[var(--surface-dark)] -mx-4 mb-4 px-5 pb-5 pt-8 text-white">
        <div className="text-[10px] font-semibold uppercase tracking-[0.14em] text-white/60">
          Usop · security
        </div>
        <h1 className="mt-0.5 text-2xl font-black">Entry pass check</h1>
        <p className="mt-1 text-xs text-white/70">
          Scan or open the driver&apos;s pass. Nothing to install or sign in to.
        </p>
      </header>

      {check.isLoading && (
        <div className="space-y-3" aria-hidden>
          <div className="h-40 animate-pulse rounded-2xl bg-muted" />
          <div className="h-24 animate-pulse rounded-2xl bg-muted" />
        </div>
      )}

      {check.isError && (
        <section role="alert" className="rounded-2xl border border-destructive/40 p-4 text-sm">
          <div className="flex items-center gap-2 font-bold">
            <ShieldAlert className="h-4 w-4" aria-hidden />
            Pass checks are unavailable
          </div>
          <p className="mt-1 text-muted-foreground">
            {(check.error as Error)?.message ?? "Check the connection and try again."}
          </p>
          <button
            onClick={() => check.refetch()}
            className="mt-3 min-h-11 w-full rounded-xl bg-primary font-bold text-primary-foreground"
          >
            Try again
          </button>
        </section>
      )}

      {check.data && <Verdict result={check.data} />}
    </main>
  );
}

function Verdict({ result }: { result: ScanPassResult }) {
  if (result.kind === "invalid") {
    return (
      <StatusCard
        tone="bad"
        icon={<ShieldX className="h-6 w-6" aria-hidden />}
        title="Not a valid pass"
        body="This code was not issued by Usop, or it has been altered. Do not let the vehicle in."
      />
    );
  }

  if (result.kind === "cancelled") {
    return (
      <StatusCard
        tone="bad"
        icon={<ShieldX className="h-6 w-6" aria-hidden />}
        title="Booking cancelled"
        body="The driver cancelled this booking. Do not let the vehicle in on this pass."
      />
    );
  }

  if (result.kind === "expired") {
    return (
      <StatusCard
        tone="muted"
        icon={<Clock3 className="h-6 w-6" aria-hidden />}
        title="Pass expired"
        body="The booking ended more than an hour ago. Ask the driver to show a current booking."
      />
    );
  }

  if (result.kind === "not_yet") {
    return (
      <StatusCard
        tone="muted"
        icon={<Clock3 className="h-6 w-6" aria-hidden />}
        title="Pass not valid yet"
        body="This pass can be checked from 15 minutes before the booking starts. Do not let the vehicle in yet."
      />
    );
  }

  const pass = result.pass;
  const notStarted = pass.status === "upcoming";
  const disputed = pass.status === "disputed";
  const finished = pass.status === "completed";

  return (
    <div className="space-y-3">
      <section
        className={`rounded-2xl border-2 p-4 ${
          notStarted || disputed
            ? "border-amber-500/60 bg-amber-500/10"
            : "border-emerald-600/50 bg-emerald-600/10"
        }`}
        aria-live="polite"
      >
        <div className="flex items-center gap-2">
          {notStarted || disputed ? (
            <ShieldAlert className="h-6 w-6 text-amber-700 dark:text-amber-400" aria-hidden />
          ) : (
            <ShieldCheck className="h-6 w-6 text-emerald-700 dark:text-emerald-500" aria-hidden />
          )}
          <h2 className="text-lg font-black">
            {notStarted
              ? "Valid pass — entry not started yet"
              : disputed
                ? "Valid pass — an issue is open"
                : finished
                  ? "Valid pass — session finished"
                  : "Valid pass — entry allowed"}
          </h2>
        </div>
        <p className="mt-1 text-xs text-muted-foreground">
          {notStarted
            ? `Let the vehicle in from ${clock(pass.startsAt)}.`
            : disputed
              ? "The driver has an open issue on this booking; the pass itself is genuine."
              : finished
                ? "The session is over; this pass stays valid for one hour after the end time."
                : `Booked until ${clock(pass.endsAt)}.`}
        </p>
      </section>

      <section className="rounded-2xl border border-border bg-card p-4">
        <div className="text-[10px] font-bold uppercase tracking-[0.12em] text-muted-foreground">
          Vehicle
        </div>
        <div className="mt-1 font-mono text-2xl font-black tracking-wider">
          {pass.plate ?? "No plate on booking"}
        </div>
        {pass.driverFirstName && (
          <div className="mt-1 text-xs text-muted-foreground">Driver: {pass.driverFirstName}</div>
        )}
      </section>

      <section className="rounded-2xl border border-border bg-card p-4 text-sm">
        <Row label="Space" value={pass.slotName} />
        <Row label="Area" value={pass.area || "—"} />
        <Row label="From" value={when(pass.startsAt)} />
        <Row label="Until" value={when(pass.endsAt)} />
        <Row label="Booking" value={pass.status} />
      </section>

      <p className="px-1 text-[11px] text-muted-foreground">
        Checked at {clock(new Date().toISOString())} IST · Usop never shows phone numbers or
        addresses on this page.
      </p>
    </div>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-baseline justify-between gap-3 border-b border-border py-1.5 last:border-0">
      <span className="text-xs text-muted-foreground">{label}</span>
      <span className="text-right font-semibold capitalize">{value}</span>
    </div>
  );
}

function StatusCard({
  tone,
  icon,
  title,
  body,
}: {
  tone: "bad" | "muted";
  icon: React.ReactNode;
  title: string;
  body: string;
}) {
  return (
    <section
      role="status"
      className={`rounded-2xl border-2 p-4 ${
        tone === "bad" ? "border-destructive/50 bg-destructive/5" : "border-border bg-muted/40"
      }`}
    >
      <div className={`flex items-center gap-2 ${tone === "bad" ? "text-destructive" : ""}`}>
        {icon}
        <h2 className="text-lg font-black">{title}</h2>
      </div>
      <p className="mt-1 text-xs text-muted-foreground">{body}</p>
    </section>
  );
}
