import {
  createFileRoute,
  Outlet,
  redirect,
  useRouter,
  useRouterState,
} from "@tanstack/react-router";
import { useEffect } from "react";
import { supabase } from "@/integrations/supabase/client";
import { useProfile } from "@/lib/queries";
import { guardDecision, signInNext } from "@/lib/guard-decision";
import { forceSignOut, shellState } from "@/lib/session";
import { BottomTabs } from "@/components/BottomTabs";
import { DesktopSidebar } from "@/components/DesktopSidebar";
import { useQueryClient } from "@tanstack/react-query";

export const Route = createFileRoute("/_authenticated")({
  ssr: false,
  beforeLoad: async ({ location }) => {
    // Cookie-local read only. `getUser()` used to make a network call to
    // /auth/v1/user here, and a 401 from it both destroyed the stored session and
    // redirected to /auth — so one rejected token became a permanent login loop.
    const { data, error } = await supabase.auth.getSession();
    const decision = guardDecision({
      hasSession: Boolean(data.session),
      readFailed: Boolean(error),
    });

    if (decision.action === "redirect") {
      if (decision.reason === "unreadable") {
        console.warn("[auth] session could not be read; redirecting to /auth");
      }
      throw redirect({
        to: "/auth",
        search: {
          next: signInNext(location.pathname, location.searchStr ?? ""),
          error: "session",
        },
      });
    }

    return { userId: data.session!.user.id };
  },
  component: Shell,
});

function Shell() {
  const {
    data: profile,
    isPending: profilePending,
    isError: profileError,
  } = useProfile();
  const state = shellState({
    isPending: profilePending,
    isError: profileError,
    hasProfile: Boolean(profile),
  });
  const router = useRouter();
  const qc = useQueryClient();
  // The booking screen owns the bottom of the viewport (sticky checkout bar). Both
  // reference apps treat checkout as its own screen rather than stacking it over the
  // tab bar, so the tabs step aside on /slot/* and the back arrow stays the way out.
  const immersive = useRouterState({
    select: (state) => state.location.pathname.startsWith("/slot/"),
  });
  // Map discovery goes full-width from 768px (tablet); route-scoped so every other
  // authenticated page keeps the centred 28rem mobile shell below lg.
  const mapShell = useRouterState({
    select: (state) =>
      state.location.pathname === "/map" || state.location.pathname.startsWith("/map/"),
  });

  useEffect(() => {
    const { data: sub } = supabase.auth.onAuthStateChange((event) => {
      if (event === "SIGNED_OUT") {
        qc.clear();
        router.navigate({ to: "/auth", replace: true });
      }
    });
    return () => sub.subscription.unsubscribe();
  }, [router, qc]);

  if (state === "loading") {
    return (
      <div className="mobile-shell flex items-center justify-center">
        <div className="text-sm text-muted-foreground">Loading…</div>
      </div>
    );
  }

  // A settled query with no profile is not loading: it means no usable session
  // (missing row, rejected token, failed read). Saying so beats an endless spinner.
  if (state === "session-lost" || !profile) {
    return (
      <div className="mobile-shell flex flex-col items-center justify-center gap-3 px-6 text-center">
        <p className="text-sm font-semibold">We couldn&apos;t load your account</p>
        <p className="text-xs text-muted-foreground">
          Your session may have ended. Try again, or sign in once more to pick up where you left
          off.
        </p>
        <div className="flex flex-wrap items-center justify-center gap-2">
          <button
            type="button"
            onClick={() => qc.invalidateQueries({ queryKey: ["profile"] })}
            className="min-h-11 rounded-full border border-border px-5 text-sm font-semibold"
          >
            Try again
          </button>
          <button
            type="button"
            onClick={() => {
              qc.clear();
              // Clears the poisoned local session (offline) and replaces the page, so no
              // router state or query cache survives into the next sign-in.
              void forceSignOut("user asked to sign in again");
            }}
            className="min-h-11 rounded-full bg-primary px-5 text-sm font-bold text-primary-foreground"
          >
            Sign in again
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className={`mobile-shell ${mapShell ? "map-shell " : ""}lg:pl-[var(--sidebar-w)]`}>
      <DesktopSidebar role={profile.role} />
      <div className="lg:mx-auto lg:w-full lg:max-w-7xl">
        <Outlet />
      </div>
      {/* /map forces a dark surface; the fixed tab bar sits outside the page's `.dark`
          wrapper, so scope the same tokens around it for the map route only. */}
      {!immersive &&
        (mapShell ? (
          <div className="dark">
            <BottomTabs role={profile.role} />
          </div>
        ) : (
          <BottomTabs role={profile.role} />
        ))}
    </div>
  );
}
