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
        search: { next: signInNext(location.pathname, location.searchStr ?? "") },
      });
    }

    return { userId: data.session!.user.id };
  },
  component: Shell,
});

function Shell() {
  const { data: profile, isLoading } = useProfile();
  const router = useRouter();
  const qc = useQueryClient();
  // The booking screen owns the bottom of the viewport (sticky checkout bar). Both
  // reference apps treat checkout as its own screen rather than stacking it over the
  // tab bar, so the tabs step aside on /slot/* and the back arrow stays the way out.
  const immersive = useRouterState({
    select: (state) => state.location.pathname.startsWith("/slot/"),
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

  if (isLoading || !profile) {
    return (
      <div className="mobile-shell flex items-center justify-center">
        <div className="text-sm text-muted-foreground">Loading…</div>
      </div>
    );
  }

  return (
    <div className="mobile-shell lg:pl-[var(--sidebar-w)]">
      <DesktopSidebar role={profile.role} />
      <div className="lg:mx-auto lg:w-full lg:max-w-7xl">
        <Outlet />
      </div>
      {!immersive && <BottomTabs role={profile.role} />}
    </div>
  );
}
