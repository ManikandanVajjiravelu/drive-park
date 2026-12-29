import { Link } from "@tanstack/react-router";
import type { Profile } from "@/lib/queries";
import { desktopNavItemsForRole } from "@/components/nav-items";
import { ThemeQuickToggle } from "@/components/ThemeToggle";

/**
 * Desktop rail (lg and up). BottomTabs is hidden there, so this is the only primary nav.
 * The shell reserves `--sidebar-w` on its left, which keeps page content centred in the
 * remaining width at every window size.
 */
export function DesktopSidebar({ role }: { role: Profile["role"] }) {
  const items = desktopNavItemsForRole(role);

  return (
    <aside
      aria-label="Main"
      className="hidden lg:fixed lg:inset-y-0 lg:left-0 lg:z-40 lg:flex lg:w-[var(--sidebar-w)] lg:flex-col lg:border-r lg:border-border lg:bg-card"
    >
      <div className="px-6 pb-6 pt-7">
        <div className="text-2xl font-black tracking-tight">
          Usop<span className="text-primary">.</span>
        </div>
        <div className="mt-1 text-[11px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
          Parking, sorted
        </div>
      </div>

      <nav className="flex-1 space-y-1 px-3">
        {items.map(({ to, icon: Icon, label }) => (
          <Link
            key={to}
            to={to}
            className="flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-semibold text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
            activeProps={{ className: "bg-primary/10 text-primary" }}
          >
            <Icon className="h-5 w-5" aria-hidden />
            {label}
          </Link>
        ))}
      </nav>

      <div className="border-t border-border px-3 py-4">
        <ThemeQuickToggle className="w-full justify-center bg-muted" />
      </div>
    </aside>
  );
}
