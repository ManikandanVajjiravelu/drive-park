import { describe, expect, it } from "vitest";
import {
  DESKTOP_DRIVER_NAV,
  bottomNavItemsForRole,
  desktopNavItemsForRole,
  navItemsForRole,
} from "@/components/nav-items";

type ItemLike = { to?: string; label: string };

function summary(items: readonly ItemLike[]) {
  return items.map(({ to, label }) => ({ to, label }));
}

describe("desktop navigation by role", () => {
  it("adds Home first for driver desktop while keeping Explore, Bookings and Profile", () => {
    const items = desktopNavItemsForRole("driver");
    expect(items).toBe(DESKTOP_DRIVER_NAV);
    expect(summary(items)).toEqual([
      { to: "/home", label: "Home" },
      { to: "/map", label: "Explore" },
      { to: "/reservations", label: "Bookings" },
      { to: "/profile", label: "Profile" },
    ]);
    expect(items.every((item) => Boolean(item.icon))).toBe(true);
  });

  it("keeps the existing owner desktop navigation unchanged", () => {
    expect(summary(desktopNavItemsForRole("landowner"))).toEqual([
      { to: "/my-slots", label: "My Slots" },
      { to: "/bookings", label: "Bookings" },
      { to: "/demand", label: "Demand" },
      { to: "/profile", label: "Profile" },
    ]);
    expect(desktopNavItemsForRole("landowner")).toEqual(navItemsForRole("landowner"));
  });
});

describe("mobile BottomTabs configuration remains unchanged", () => {
  it("keeps the driver 5-tab list with disabled Messages and centre Map", () => {
    const items = bottomNavItemsForRole("driver");
    expect(summary(items)).toEqual([
      { to: "/home", label: "Home" },
      { to: "/reservations", label: "Bookings" },
      { to: "/map", label: "Map" },
      { to: undefined, label: "Messages" },
      { to: "/profile", label: "Profile" },
    ]);
    expect(items.find((item) => item.label === "Messages")?.disabled).toBe(true);
    expect(items.find((item) => item.label === "Map")?.center).toBe(true);
  });

  it("keeps the owner bottom navigation unchanged", () => {
    expect(summary(bottomNavItemsForRole("landowner"))).toEqual([
      { to: "/my-slots", label: "My Slots" },
      { to: "/bookings", label: "Bookings" },
      { to: "/demand", label: "Demand" },
      { to: "/profile", label: "Profile" },
    ]);
  });
});
