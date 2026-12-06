import { Link } from "@tanstack/react-router";
import type { Profile } from "@/lib/queries";
import { navItemsForRole } from "@/components/nav-items";

/**
 * Mobile tab bar (below lg). Hidden at lg where DesktopSidebar takes over; the `/slot/*`
 * checkout rule still unmounts it entirely on phones.
 */
export function BottomTabs({ role }: { role: Profile["role"] }) {
  const items = navItemsForRole(role);

  return (
    <nav
      aria-label="Main"
      className="fixed bottom-0 left-1/2 z-50 w-full max-w-md -translate-x-1/2 border-t border-border/60 bg-background/95 backdrop-blur-md supports-[backdrop-filter]:bg-background/75 lg:hidden"
    >
      <div className="flex items-center justify-around gap-1 px-2 pt-1.5 pb-[max(0.5rem,env(safe-area-inset-bottom))]">
        {items.map(({ to, icon: Icon, label }) => (
          <Link
            key={to}
            to={to}
            className="relative flex min-h-11 min-w-11 flex-1 flex-col items-center justify-center gap-1 rounded-xl py-1 text-muted-foreground transition-[color,transform] duration-200 ease-out hover:text-foreground active:scale-[0.97] motion-reduce:transition-none motion-reduce:active:scale-100 [&.active]:text-accent-text"
            activeProps={{ className: "active", "aria-current": "page" }}
          >
            <Icon className="h-6 w-6" aria-hidden />
            <span className="text-[10px] font-semibold uppercase tracking-wide">{label}</span>
            <span
              aria-hidden
              className="absolute bottom-0.5 h-1 w-1 rounded-full bg-accent-text opacity-0 transition-opacity duration-200 [.active_&]:opacity-100"
            />
          </Link>
        ))}
      </div>
    </nav>
  );
}
