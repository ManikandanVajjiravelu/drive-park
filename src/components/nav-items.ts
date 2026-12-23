import { BarChart3, Calendar, ClipboardList, LayoutGrid, Map, User } from "lucide-react";
import type { Profile } from "@/lib/queries";

/**
 * The single source of truth for primary navigation. BottomTabs (mobile) and
 * DesktopSidebar (lg) both render this list, so the driver and owner journeys can never
 * drift between breakpoints.
 */
const DRIVER_NAV = [
  { to: "/map", icon: Map, label: "Explore" },
  { to: "/reservations", icon: Calendar, label: "Bookings" },
  { to: "/profile", icon: User, label: "Profile" },
] as const;

const OWNER_NAV = [
  { to: "/my-slots", icon: LayoutGrid, label: "My Slots" },
  { to: "/bookings", icon: ClipboardList, label: "Bookings" },
  { to: "/demand", icon: BarChart3, label: "Demand" },
  { to: "/profile", icon: User, label: "Profile" },
] as const;

export type NavItem = (typeof DRIVER_NAV)[number] | (typeof OWNER_NAV)[number];

export function navItemsForRole(role: Profile["role"]): readonly NavItem[] {
  return role === "driver" ? DRIVER_NAV : OWNER_NAV;
}
