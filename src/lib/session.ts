import type { User } from "@supabase/supabase-js";
import { supabase } from "@/integrations/supabase/client";

/**
 * The signed-in user, read from the local session store.
 *
 * Deliberately NOT `supabase.auth.getUser()`. That call goes to the network on every
 * read (`GET /auth/v1/user`), so a token the server rejects turns ordinary page loads
 * into 401s and — because callers treat `user: null` as "still loading" — an endless
 * loader. `getSession()` resolves the same user from the cookie the browser already
 * holds; anything that needs proof of identity is verified server-side.
 *
 * It can still refresh an expired token (that is the browser client's job, and it has
 * somewhere to write the rotated token back). If the refresh fails, this returns null.
 */
export async function currentUser(): Promise<User | null> {
  const { data, error } = await supabase.auth.getSession();
  if (error) return null;
  return data.session?.user ?? null;
}

export type ShellState = "loading" | "ready" | "session-lost";

/**
 * What the authenticated shell should render.
 *
 * The regression this exists to prevent: a profile query that resolves `null` (no
 * session, missing row, or a rejected token) is NOT loading. Treating it as loading is
 * what produced a permanent "Loading…" screen, because the loader was re-rendered
 * forever and never errored.
 */
export function shellState(input: {
  isPending: boolean;
  isError: boolean;
  hasProfile: boolean;
}): ShellState {
  if (input.isPending) return "loading";
  if (input.isError || !input.hasProfile) return "session-lost";
  return "ready";
}
