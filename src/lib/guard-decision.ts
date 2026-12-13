/**
 * Pure decisions for the `_authenticated` guard.
 *
 * Kept out of the route file so they can be tested without a router, a Supabase client
 * or a browser. The guard itself only reads the cookie-local session; it must never
 * call `getUser()`, because a 401 from that call destroys the session and turns a
 * transient failure into a redirect loop.
 */
import { safeNextPath } from "./safe-next";

export type GuardState = {
  /** True when the auth client returned a session from its local store. */
  hasSession: boolean;
  /** True when the client reported an error while reading that session. */
  readFailed?: boolean;
};

export type GuardDecision =
  | { action: "allow" }
  | { action: "redirect"; reason: "no-session" | "unreadable" };

export function guardDecision(state: GuardState): GuardDecision {
  if (state.hasSession && !state.readFailed) return { action: "allow" };
  // "Unreadable" is distinct so the caller can log it rather than treat a storage
  // problem as a signed-out visitor.
  return { action: "redirect", reason: state.hasSession ? "unreadable" : "no-session" };
}

/**
 * The path `/auth` should return to after signing in. Falls back to `/home` rather
 * than handing the auth page something it would reject anyway.
 */
export function signInNext(pathname: string, search: string): string {
  return safeNextPath(`${pathname}${search}`) ?? "/home";
}
