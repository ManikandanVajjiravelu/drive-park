import { Link, useRouterState } from "@tanstack/react-router";
import type { Profile } from "@/lib/queries";
import { bottomNavItemsForRole, type BottomNavItem } from "@/components/nav-items";

/**
 * Mobile tab bar (below lg). Hidden at lg where DesktopSidebar takes over; the `/slot/*`
 * checkout rule still unmounts it entirely on phones.
 */
export function BottomTabs({ role }: { role: Profile["role"] }) {
  const items = bottomNavItemsForRole(role);
  const driver = role === "driver";
  const pathname = useRouterState({ select: (state) => state.location.pathname });

  function isActive(item: BottomNavItem): boolean {
    if (!item.to || item.disabled) return false;
    const prefixes = item.activePaths ?? [item.to];
    return prefixes.some((prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`));
  }

  return (
    <nav
      aria-label="Main"
      className="fixed bottom-0 left-1/2 z-50 w-full max-w-md -translate-x-1/2 border-t border-border/70 bg-card/95 shadow-lg shadow-primary/10 backdrop-blur-md supports-[backdrop-filter]:bg-card/85 lg:hidden"
    >
      <div
        className={`flex items-center justify-around gap-1 px-2 pt-1.5 pb-[max(0.5rem,env(safe-area-inset-bottom))] ${driver ? "overflow-visible" : ""}`}
      >
        {items.map((item) => {
          const Icon = item.icon;
          const active = isActive(item);

          if (item.disabled) {
            return (
              <button
                key={item.key}
                type="button"
                disabled
                aria-disabled="true"
                aria-label={`${item.label} — coming soon`}
                className="relative flex min-h-11 min-w-11 flex-1 cursor-not-allowed flex-col items-center justify-center gap-1 rounded-xl py-1 text-muted-foreground/60 opacity-70"
              >
                <Icon className="h-5 w-5" aria-hidden />
                <span className="text-[10px] font-semibold tracking-wide">{item.label}</span>
              </button>
            );
          }

          if (item.center) {
            return (
              <Link
                key={item.key}
                to={item.to!}
                aria-current={active ? "page" : undefined}
                className="relative flex min-h-11 min-w-11 flex-1 flex-col items-center justify-center gap-1 rounded-xl py-1 text-muted-foreground transition-[color,transform] duration-200 ease-out hover:text-foreground active:scale-[0.97] motion-reduce:transition-none motion-reduce:active:scale-100"
              >
                <span
                  className={`absolute -top-7 grid h-14 w-14 place-items-center rounded-full bg-primary text-primary-foreground shadow-lg shadow-primary/30 ring-4 transition-[box-shadow,transform] duration-200 ${
                    active ? "scale-105 ring-accent" : "ring-background"
                  }`}
                >
                  <Icon className="h-6 w-6" aria-hidden />
                </span>
                <span
                  className={`mt-6 text-[10px] font-semibold tracking-wide ${active ? "text-primary" : ""}`}
                >
                  {item.label}
                </span>
              </Link>
            );
          }

          return (
            <Link
              key={item.key}
              to={item.to!}
              aria-current={active ? "page" : undefined}
              className={`relative flex min-h-11 min-w-11 flex-1 flex-col items-center justify-center gap-1 rounded-xl py-1 transition-[color,transform,background-color] duration-200 ease-out active:scale-[0.97] motion-reduce:transition-none motion-reduce:active:scale-100 ${
                active
                  ? driver
                    ? "bg-secondary/70 text-primary"
                    : "text-accent-text"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              <Icon className="h-5 w-5" aria-hidden />
              <span className="text-[10px] font-semibold tracking-wide">{item.label}</span>
              <span
                aria-hidden
                className={`absolute bottom-0.5 h-1 w-1 rounded-full ${driver ? "bg-primary" : "bg-accent-text"} transition-opacity duration-200 ${
                  active ? "opacity-100" : "opacity-0"
                }`}
              />
            </Link>
          );
        })}
      </div>
    </nav>
  );
}
