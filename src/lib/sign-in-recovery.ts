/**
 * Pure decisions for the sign-out loop breaker.
 *
 * The first forced sign-out within the window clears the session and sends the user to
 * `/auth`. The second within the same window does the same but routes to the
 * "Sign-in problem" panel instead of another silent bounce. Anything after that is
 * suppressed entirely — no clear, no navigation — so a dead token cannot spin the app.
 */

export const SIGN_OUT_WINDOW_MS = 60_000;
export const SIGN_OUT_TIMES_KEY = "usop.signout.times";
export const SIGN_IN_PROBLEM_KEY = "usop.signin.problem";

export type SignInFailureReason =
  | "no-session"
  | "cookie-unreadable"
  | "token-rejected"
  | "refresh-failed"
  | "callback-failed";

export const SIGN_IN_FAILURE_REASONS: readonly SignInFailureReason[] = [
  "no-session",
  "cookie-unreadable",
  "token-rejected",
  "refresh-failed",
  "callback-failed",
];

export type SignOutAction = "sign-out-redirect" | "sign-out-panel" | "suppress";

export function decideSignOutAction(input: {
  previousTimes: readonly number[];
  now: number;
  windowMs?: number;
}): { action: SignOutAction; nextTimes: number[] } {
  const windowMs = input.windowMs ?? SIGN_OUT_WINDOW_MS;
  const valid = (input.previousTimes ?? []).filter(
    (time) => Number.isFinite(time) && time <= input.now,
  );
  const recent = valid.filter((time) => input.now - time < windowMs);

  if (recent.length === 0) return { action: "sign-out-redirect", nextTimes: [input.now] };
  if (recent.length === 1) return { action: "sign-out-panel", nextTimes: [...recent, input.now] };
  return { action: "suppress", nextTimes: recent };
}

/**
 * The panel's reason code for a session diagnosis. `ok` is not a failure and maps to
 * null so it can never be shown as a problem.
 */
export function reasonFromDiagnosis(
  diagnosis: "ok" | "no-session" | "cookie-unreadable" | "token-rejected",
): SignInFailureReason | null {
  if (diagnosis === "ok") return null;
  return diagnosis;
}

/**
 * A 401 only means "the token is dead" when the request carried a user token. One that
 * carried none (anonymous call, or the anon key) is not a reason to sign anyone out.
 */
export function isRefreshableUnauthorized(input: {
  status: number;
  carriedUserToken: boolean;
}): boolean {
  return input.status === 401 && input.carriedUserToken;
}

/** The stored timestamps from the sign-out loop breaker. Pure; caller supplies storage. */
export function parseSignOutTimes(raw: string | null): number[] {
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((value): value is number => typeof value === "number" && Number.isFinite(value));
  } catch {
    return [];
  }
}

/** Only ever one of the five known codes; a stale/typo'd value reads as absent. */
export function parseSignInProblem(raw: string | null): SignInFailureReason | null {
  if (!raw) return null;
  return (SIGN_IN_FAILURE_REASONS as readonly string[]).includes(raw)
    ? (raw as SignInFailureReason)
    : null;
}
