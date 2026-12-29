import {
  BarChart3,
  Calendar,
  ClipboardList,
  Home,
  LayoutGrid,
  Map,
  MessageCircle,
  User,
  type LucideIcon,
} from "lucide-react";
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

/**
 * Driver desktop rail: Home first, followed by the existing Explore / Bookings / Profile
 * links. Mobile BottomTabs keeps its own five-tab list below.
 */
export const DESKTOP_DRIVER_NAV = [
  { to: "/home", icon: Home, label: "Home" },
  { to: "/map", icon: Map, label: "Explore" },
  { to: "/reservations", icon: Calendar, label: "Bookings" },
  { to: "/profile", icon: User, label: "Profile" },
] as const;

export type DesktopNavItem = (typeof DESKTOP_DRIVER_NAV)[number] | (typeof OWNER_NAV)[number];

export function desktopNavItemsForRole(role: Profile["role"]): readonly DesktopNavItem[] {
  return role === "driver" ? DESKTOP_DRIVER_NAV : OWNER_NAV;
}

/**
 * Bottom-bar entries. The desktop rail keeps `navItemsForRole` unchanged; only the
 * driver's mobile nav is the approved 5-tab layout (Home / Bookings / Map / Messages /
 * Profile). Messages is visible but aria-disabled until 005; it has no route.
 */
export type BottomNavItem = {
  key: string;
  to?: NavItem["to"] | "/home";
  icon: LucideIcon;
  label: string;
  disabled?: boolean;
  center?: boolean;
  /** Exact path prefixes that make this tab current; omitted means `to` + descendants. */
  activePaths?: readonly string[];
};

const DRIVER_BOTTOM_NAV: readonly BottomNavItem[] = [
  { key: "home", to: "/home", icon: Home, label: "Home", activePaths: ["/home"] },
  {
    key: "bookings",
    to: "/reservations",
    icon: Calendar,
    label: "Bookings",
    activePaths: ["/reservations"],
  },
  {
    key: "map",
    to: "/map",
    icon: Map,
    label: "Map",
    center: true,
    activePaths: ["/map", "/slot"],
  },
  { key: "messages", icon: MessageCircle, label: "Messages", disabled: true, activePaths: [] },
  {
    key: "profile",
    to: "/profile",
    icon: User,
    label: "Profile",
    activePaths: ["/profile", "/verification", "/vehicles"],
  },
];

export function bottomNavItemsForRole(role: Profile["role"]): readonly BottomNavItem[] {
  if (role === "driver") return DRIVER_BOTTOM_NAV;
  // Owner bottom navigation is unchanged: same tabs, labels, icons and order as before.
  return navItemsForRole(role).map((item) => ({
    key: item.to,
    to: item.to,
    icon: item.icon,
    label: item.label,
  }));
}
