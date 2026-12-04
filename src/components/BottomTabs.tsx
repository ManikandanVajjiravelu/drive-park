import { Link } from "@tanstack/react-router";
import { Map, Calendar, User, LayoutGrid, ClipboardList, BarChart3 } from "lucide-react";
import type { Profile } from "@/lib/queries";

export function BottomTabs({ role }: { role: Profile["role"] }) {
  const items =
    role === "driver"
      ? [
          { to: "/map", icon: Map, label: "Map" },
          { to: "/reservations", icon: Calendar, label: "Bookings" },
          { to: "/profile", icon: User, label: "Profile" },
        ]
      : [
          { to: "/my-slots", icon: LayoutGrid, label: "My Slots" },
          { to: "/bookings", icon: ClipboardList, label: "Bookings" },
          { to: "/demand", icon: BarChart3, label: "Demand" },
          { to: "/profile", icon: User, label: "Profile" },
        ];

  return (
    <nav
      aria-label="Main"
      className="fixed bottom-0 left-1/2 z-50 w-full max-w-md -translate-x-1/2 border-t border-border/60 bg-background/95 backdrop-blur-md supports-[backdrop-filter]:bg-background/75"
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
