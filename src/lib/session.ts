import type { User } from "@supabase/supabase-js";
import { setUnauthorizedHandler, supabase } from "@/integrations/supabase/client";
import { safeNextPath } from "./safe-next";
import {
  decideSignOutAction,
  parseSignOutTimes,
  reasonFromDiagnosis,
  SIGN_IN_PROBLEM_KEY,
  SIGN_OUT_TIMES_KEY,
  type SignInFailureReason,
} from "./sign-in-recovery";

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

/**
 * Whether the browser is holding a Supabase session cookie at all.
 *
 * Password and OTP sign-in write the session with `document.cookie`. If a privacy
 * setting, an extension or an iframe context blocks that, sign-in still "succeeds" and
 * every later read is anonymous — so the caller checks this before navigating and says
 * what happened. Accepts the chunked names (`…-auth-token.0`) as well as the plain one.
 */
const SESSION_COOKIE = /(?:^|;\s*)sb-[^=;]*?-auth-token(?:\.\d+)?=/;

export function sessionCookiePresent(cookieHeader: string | null | undefined): boolean {
  if (typeof cookieHeader !== "string" || cookieHeader.length === 0) return false;
  return SESSION_COOKIE.test(cookieHeader);
}

export type SessionDiagnosis = "ok" | "no-session" | "cookie-unreadable" | "token-rejected";

/**
 * Name the state the app is in, from facts the caller already has. Pure, and it never
 * sees a cookie value — only whether one is there.
 *
 * `token-rejected` is the limbo case: the cookie and the session are both present, but
 * PostgREST answered 401, so every query will fail while the local session looks fine.
 */
export function diagnoseSession(input: {
  hasDocument: boolean;
  hasCookie: boolean;
  hasSession: boolean;
  restStatus?: number | null;
}): SessionDiagnosis {
  // On the server there is no `document.cookie`, so a missing session says nothing
  // about the browser's cookie — do not blame the cookie there.
  if (!input.hasDocument) return input.hasSession ? "ok" : "no-session";
  if (!input.hasCookie && !input.hasSession) return "no-session";
  if (input.hasSession && input.restStatus === 401) return "token-rejected";
  if (!input.hasSession) return "cookie-unreadable";
  return "ok";
}

let forceSignOutInFlight = false;

/**
 * Clear the local session and start over at `/auth`.
 *
 * Deliberately destructive and deliberately offline: `scope: "local"` removes the
 * stored session without calling the logout endpoint, which the dead token would
 * reject anyway. The redirect uses `location.replace` so no router state or query
 * cache survives the reset.
 *
 * The loop breaker: the first forced sign-out within a minute redirects to `/auth` for
 * a normal sign-in. A second within the same minute redirects (once) to `/auth` where
 * the "Sign-in problem" panel explains the reason. Anything after that does nothing.
 */
export async function forceSignOut(
  reason: string,
  detail?: { restStatus?: number | null; code?: SignInFailureReason },
): Promise<void> {
  if (forceSignOutInFlight) return;
  if (typeof window === "undefined") return;
  // Already signing in: do not bounce the page the user is typing into.
  if (window.location.pathname.startsWith("/auth")) return;

  forceSignOutInFlight = true;
  const next = safeNextPath(`${window.location.pathname}${window.location.search}`) ?? "/home";

  let hasSession = false;
  try {
    const { data } = await supabase.auth.getSession();
    hasSession = Boolean(data.session);
  } catch {
    // Unreadable session is itself a reason to sign out.
  }

  const state = diagnoseSession({
    hasDocument: true,
    hasCookie: sessionCookiePresent(document.cookie),
    hasSession,
    restStatus: detail?.restStatus ?? null,
  });

  let previousTimes: number[] = [];
  try {
    previousTimes = parseSignOutTimes(sessionStorage.getItem(SIGN_OUT_TIMES_KEY));
  } catch {
    // Storage unavailable: behave as if there is no history (first sign-out).
  }

  const decision = decideSignOutAction({ previousTimes, now: Date.now() });

  if (decision.action === "suppress") {
    console.warn(`[auth] forced sign-out suppressed (loop already broken): ${reason}`);
    return;
  }

  try {
    sessionStorage.setItem(SIGN_OUT_TIMES_KEY, JSON.stringify(decision.nextTimes));
  } catch {
    // Without the record the loop breaker is weaker, but the sign-out still happens.
  }

  const code: SignInFailureReason =
    detail?.code ?? reasonFromDiagnosis(state) ?? "token-rejected";

  console.warn(`[auth] forcing sign-out (${state}): ${reason}`);

  try {
    await supabase.auth.signOut({ scope: "local" });
  } catch (error) {
    // A failed clear must not block the redirect: the page reset is the real recovery.
    console.warn("[auth] local sign-out failed; continuing to /auth", error);
  } finally {
    if (decision.action === "sign-out-panel") {
      try {
        sessionStorage.setItem(SIGN_IN_PROBLEM_KEY, code);
      } catch {
        // Panel falls back to showing without a reason code.
      }
      window.location.replace("/auth");
    } else {
      window.location.replace(`/auth?next=${encodeURIComponent(next)}`);
    }
  }
}

/**
 * "Clear this device's sign-in data": the cookies the browser will let us remove, our
 * own stored keys, and the local session. Never logs or returns any of the values.
 */
export async function clearDeviceSignInData(): Promise<void> {
  if (typeof document !== "undefined") {
    const names = document.cookie
      .split(";")
      .map((part) => part.split("=")[0]?.trim() ?? "")
      .filter((name) => name.startsWith("sb-"));
    for (const name of names) {
      document.cookie = `${name}=; Max-Age=0; Path=/`;
    }
  }
  try {
    for (const key of [
      "usop.otp.attempts",
      "usop:recent-places:v1",
      SIGN_OUT_TIMES_KEY,
      SIGN_IN_PROBLEM_KEY,
    ]) {
      localStorage.removeItem(key);
      sessionStorage.removeItem(key);
    }
  } catch {
    // Storage unavailable: the session clear below is what matters.
  }
  try {
    await supabase.auth.signOut({ scope: "local" });
  } catch {
    // Nothing more we can do client-side.
  }
}

let refreshInFlight: Promise<string | null> | null = null;

/** One refresh shared by every 401 that lands while it is running. */
async function refreshAccessTokenOnce(): Promise<string | null> {
  if (refreshInFlight) return refreshInFlight;

  const attempt = supabase.auth
    .refreshSession()
    .then(({ data, error }) => (!error && data.session ? data.session.access_token : null))
    .catch(() => null);

  refreshInFlight = attempt;
  try {
    return await attempt;
  } finally {
    if (refreshInFlight === attempt) refreshInFlight = null;
  }
}

/**
 * A PostgREST 401 on a request that carried a user token. Refresh once, retry once;
 * only if either fails do we treat the session as dead. No token is ever logged.
 */
async function handleUnauthorized(context: {
  retry: (accessToken: string) => Promise<Response>;
}): Promise<Response | null> {
  const token = await refreshAccessTokenOnce();

  if (token) {
    try {
      const retried = await context.retry(token);
      if (retried.status !== 401) return retried;
    } catch {
      // Network failure on the retry: fall through to the sign-out decision.
    }
    await forceSignOut("access token still rejected after refresh", {
      restStatus: 401,
      code: "token-rejected",
    });
    return null;
  }

  await forceSignOut("session refresh failed", { code: "refresh-failed" });
  return null;
}

// Wired here rather than in `client.ts` so the fetch wrapper stays free of auth policy.
setUnauthorizedHandler(handleUnauthorized);
