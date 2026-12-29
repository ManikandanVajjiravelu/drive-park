import { safeNextPath } from "./safe-next";

/**
 * Paths that mean "I came here to list or manage a parking space".
 *
 * The landing page sends hosts to `/auth?mode=signup&next=/add-slot`. Without this intent,
 * signup defaulted to the driver role, so a new host landed on the driver map after the
 * next login. Host intent only changes the *default* signup role; the user can still choose
 * Driver, and the value is the same self-selected profile role the form already offered.
 */
export const HOST_NEXT_PREFIXES = ["/add-slot", "/my-slots", "/verification", "/bookings"];

export function isHostIntentNext(raw: string | null | undefined): boolean {
  const safe = safeNextPath(raw);
  if (!safe) return false;
  try {
    const pathname = new URL(safe, "https://usop.local").pathname;
    return HOST_NEXT_PREFIXES.some(
      (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`),
    );
  } catch {
    return false;
  }
}

/** Signup default: host intent preselects landowner; everything else stays driver. */
export function signupRoleForNext(raw: string | null | undefined): "driver" | "landowner" {
  return isHostIntentNext(raw) ? "landowner" : "driver";
}
