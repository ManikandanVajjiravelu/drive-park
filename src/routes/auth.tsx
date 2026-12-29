import { createFileRoute, useNavigate, Link } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { z } from "zod";
import { supabase } from "@/integrations/supabase/client";
import { toast } from "sonner";
import { canonicalAuthOrigin, safeNextPath } from "@/lib/safe-next";
import { isHostIntentNext, signupRoleForNext } from "@/lib/auth-intent";
import { clearDeviceSignInData, sessionCookiePresent } from "@/lib/session";
import {
  parseSignInProblem,
  SIGN_IN_PROBLEM_KEY,
  SIGN_OUT_TIMES_KEY,
  type SignInFailureReason,
} from "@/lib/sign-in-recovery";
import { ValidatedField } from "@/components/ValidatedField";
import {
  nameSchema,
  phoneSchema,
  emailSchema,
  otpSchema,
  formatName,
  formatDigits,
  validate,
  checkOtpThrottle,
  type OtpAttempt,
} from "@/lib/validation";

const passwordSchema = z.string().min(6, "Password must be at least 6 characters");

const OTP_STORE_KEY = "usop.otp.attempts";

function readOtpAttempts(): OtpAttempt[] {
  try {
    const raw = localStorage.getItem(OTP_STORE_KEY);
    return raw ? (JSON.parse(raw) as OtpAttempt[]) : [];
  } catch {
    return [];
  }
}

function recordOtpAttempt(identifier: string) {
  try {
    const next = [...readOtpAttempts(), { phone: identifier, at: Date.now() }].slice(-20);
    localStorage.setItem(OTP_STORE_KEY, JSON.stringify(next));
  } catch {
    /* ignore storage failures */
  }
}

const searchSchema = z.object({
  mode: z.enum(["signin", "signup"]).optional(),
  next: z.string().optional(),
  error: z.string().optional(),
});

export const Route = createFileRoute("/auth")({
  ssr: false,
  validateSearch: searchSchema,
  component: AuthPage,
});

function sanitizeNext(next: string | undefined): string | null {
  // One shared rule with the public map: same-origin absolute paths only, never a
  // scheme, never `//host`, never an encoded variant of either.
  return safeNextPath(next);
}

/** A one-line hint for the two Supabase messages users actually hit. */
function loginHint(message: string): string | null {
  if (/email not confirmed/i.test(message)) {
    return "Check your inbox for the confirmation link, then sign in again.";
  }
  if (/invalid login credentials/i.test(message)) {
    return 'Check your email and password, or use "Email code" to sign in.';
  }
  return null;
}

/** True when the client can read the session it just stored. */
async function sessionIsStored(): Promise<boolean> {
  const { data, error } = await supabase.auth.getSession();
  return !error && Boolean(data.session);
}

function AuthPage() {
  const search = Route.useSearch();
  const navigate = useNavigate();
  const nextPath = sanitizeNext(search.next);
  const hostIntent = isHostIntentNext(nextPath);
  const [mode, setMode] = useState<"signin" | "signup">(search.mode ?? "signin");
  const [method, setMethod] = useState<"password" | "otp">("password");
  const [loading, setLoading] = useState(false);

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  // The landing page's "List your parking space" sends next=/add-slot; preselect the host
  // role for that intent so onboarding doesn't silently create a driver account.
  const [role, setRole] = useState<"driver" | "landowner">(() => signupRoleForNext(nextPath));
  const [otpSent, setOtpSent] = useState(false);
  const [otp, setOtp] = useState("");
  const [tos, setTos] = useState(false);
  const [formError, setFormError] = useState<{ message: string; hint: string | null } | null>(null);
  const [problem, setProblem] = useState<SignInFailureReason | null>(null);

  useEffect(() => {
    try {
      setProblem(parseSignInProblem(sessionStorage.getItem(SIGN_IN_PROBLEM_KEY)));
    } catch {
      setProblem(null);
    }
  }, []);

  function clearLoopState() {
    try {
      sessionStorage.removeItem(SIGN_OUT_TIMES_KEY);
      sessionStorage.removeItem(SIGN_IN_PROBLEM_KEY);
    } catch {
      /* storage may be blocked */
    }
    setProblem(null);
  }

  async function clearThisDevice() {
    await clearDeviceSignInData();
    window.location.replace("/auth");
  }

  useEffect(() => {
    // If the visitor switches tabs or arrives again with host intent, default to Host.
    if (mode === "signup" && hostIntent) setRole("landowner");
  }, [hostIntent, mode]);

  const otpMode = mode === "signin" && method === "otp";

  const formValid = otpMode
    ? validate(emailSchema, email) === null && (!otpSent || validate(otpSchema, otp) === null)
    : validate(emailSchema, email) === null &&
      validate(passwordSchema, password) === null &&
      (mode === "signin" ||
        (tos && validate(nameSchema, name) === null && validate(phoneSchema, phone) === null));

  function goNext() {
    if (nextPath) window.location.href = nextPath;
    else navigate({ to: "/home" });
  }

  /**
   * A sign-in call resolves after the client has stored the session, but "after" is
   * not a guarantee. Confirm it is readable before navigating, so a missing session
   * surfaces here as an error instead of bouncing off the guard and looking like a
   * login loop.
   */
  async function goNextWhenStored() {
    if (!(await sessionIsStored())) {
      toast.error("Signed in, but the session could not be saved. Allow cookies and try again.");
      return;
    }
    // A session in memory is not a session the next page load can read. Password and OTP
    // sign-in write this cookie from the browser, so a blocked cookie looks like success
    // and then behaves like being signed out.
    if (!sessionCookiePresent(document.cookie)) {
      toast.error(
        "Login succeeded, but the browser blocked the session cookie. Please check your privacy settings or try a different browser.",
      );
      return;
    }
    goNext();
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setFormError(null);
    setLoading(true);
    try {
      if (otpMode) {
        if (!otpSent) {
          const throttle = checkOtpThrottle(readOtpAttempts(), email, Date.now());
          if (!throttle.allowed) {
            toast.error(
              throttle.reason === "cooldown"
                ? `Please wait ${Math.ceil(throttle.retryInMs / 1000)}s before requesting another code`
                : "Too many code requests. Try again later.",
            );
            return;
          }

          const { error } = await supabase.auth.signInWithOtp({
            email,
            options: { shouldCreateUser: false },
          });
          if (error) throw error;
          recordOtpAttempt(email);
          setOtpSent(true);
          toast.success("We emailed you a 6-digit code");
        } else {
          const { error } = await supabase.auth.verifyOtp({
            email,
            token: otp,
            type: "email",
          });
          if (error) throw error;
          await goNextWhenStored();
        }
      } else if (mode === "signup") {
        const emailRedirectTo = nextPath
          ? `${window.location.origin}${nextPath}`
          : window.location.origin;
        const { data: signUpData, error } = await supabase.auth.signUp({
          email,
          password,
          options: {
            emailRedirectTo,
            data: { name, phone, role },
          },
        });
        if (error) throw error;
        toast.success("Account created");
        // With email confirmation on, signUp returns no session yet: that flow finishes
        // through the confirmation link, so there is nothing stored to verify here.
        if (signUpData.session) await goNextWhenStored();
        else goNext();
      } else {
        const { error } = await supabase.auth.signInWithPassword({ email, password });
        if (error) throw error;
        await goNextWhenStored();
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : "Auth failed";
      // Supabase's own text is kept; the hint is a second line, not a replacement.
      toast.error(message);
      setFormError({ message, hint: loginHint(message) });
    } finally {
      setLoading(false);
    }
  }

  async function signInWithGoogle() {
    setLoading(true);
    try {
      // PKCE: Supabase returns a one-time code to the server callback, which exchanges it
      // for cookies the middleware can read. Never redirect to the page that started auth.
      // `next` is carried through and validated again inside the callback.
      // The origin is canonicalised so a www visitor sends the allowlisted apex URI.
      const origin = canonicalAuthOrigin(window.location.origin);
      const redirectTo = nextPath
        ? `${origin}/auth/callback?next=${encodeURIComponent(nextPath)}`
        : `${origin}/auth/callback`;
      const { error } = await supabase.auth.signInWithOAuth({
        provider: "google",
        options: { redirectTo, queryParams: { prompt: "select_account" } },
      });
      if (error) throw error;
    } catch (err) {
      console.warn("[auth] oauth-start-failed");
      const message = err instanceof Error ? err.message : "Google sign-in failed";
      toast.error(message);
      setFormError({ message, hint: null });
      // If the browser never left, the URL should still say why on reload.
      navigate({
        to: "/auth",
        search: { next: nextPath ?? undefined, error: "oauth" },
        replace: true,
      });
    } finally {
      setLoading(false);
    }
  }

  async function forgotPassword() {
    if (validate(emailSchema, email) !== null) {
      toast.error("Enter your email first");
      return;
    }
    const { error } = await supabase.auth.resetPasswordForEmail(email, {
      redirectTo: `${window.location.origin}/reset-password`,
    });
    if (error) toast.error(error.message);
    else toast.success("Password reset link sent");
  }

  return (
    <div className="mobile-shell">
      <div className="bg-[var(--surface-dark)] text-white px-6 pt-12 pb-8 rounded-b-3xl">
        <Link to="/" className="text-white/60 text-sm">
          ← Back
        </Link>
        <h1 className="mt-4 text-3xl font-black">
          {mode === "signup"
            ? hostIntent
              ? "Create your host account"
              : "Create your Usop account"
            : "Welcome back"}
        </h1>
      </div>

      {search.error === "oauth" || search.error === "callback" || search.error === "session" ? (
        <div
          role="alert"
          className="mx-6 mt-4 rounded-xl border border-destructive/50 bg-destructive/10 p-3 text-xs"
        >
          {search.error === "oauth"
            ? "Sign-in was cancelled or the provider did not finish. Try again."
            : search.error === "callback"
              ? "We could not finish signing you in. Try again."
              : "Your session was not found. Sign in again to continue."}
        </div>
      ) : null}

      {problem ? (
        <div
          role="alert"
          className="mx-6 mt-4 rounded-xl border border-destructive/50 bg-destructive/10 p-3 text-xs"
        >
          <div className="font-bold">Sign-in problem</div>
          <p className="mt-1">
            Reason: <code>{problem}</code>
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            <button
              type="button"
              onClick={clearLoopState}
              className="min-h-11 rounded-full border border-border px-4 font-semibold"
            >
              Try again
            </button>
            <button
              type="button"
              onClick={clearThisDevice}
              className="min-h-11 rounded-full bg-primary px-4 font-bold text-primary-foreground"
            >
              Clear this device&apos;s sign-in data
            </button>
          </div>
        </div>
      ) : null}

      {formError ? (
        <div
          role="alert"
          className="mx-6 mt-4 rounded-xl border border-destructive/50 bg-destructive/10 p-3 text-xs"
        >
          <div>{formError.message}</div>
          {formError.hint ? (
            <div className="mt-1 text-muted-foreground">{formError.hint}</div>
          ) : null}
        </div>
      ) : null}

      <form onSubmit={submit} className="px-6 py-6 space-y-4">
        {mode === "signin" && (
          <div className="grid grid-cols-2 gap-1 rounded-2xl bg-muted p-1">
            {(["password", "otp"] as const).map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => {
                  setMethod(m);
                  setOtpSent(false);
                  setOtp("");
                }}
                className={`rounded-xl py-2 text-sm font-semibold transition ${
                  method === m ? "bg-background text-foreground shadow-sm" : "text-muted-foreground"
                }`}
              >
                {m === "password" ? "Email & password" : "Email code"}
              </button>
            ))}
          </div>
        )}

        {mode === "signup" && (
          <>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setRole("driver")}
                aria-pressed={role === "driver"}
                className={`rounded-2xl border-2 p-4 text-left transition ${role === "driver" ? "border-primary bg-primary/10" : "border-border"}`}
              >
                <div className="font-bold">Driver</div>
                <div className="text-xs text-muted-foreground">Find parking</div>
              </button>
              <button
                type="button"
                onClick={() => setRole("landowner")}
                aria-pressed={role === "landowner"}
                className={`rounded-2xl border-2 p-4 text-left transition ${role === "landowner" ? "border-primary bg-primary/10" : "border-border"}`}
              >
                <div className="font-bold">Landowner</div>
                <div className="text-xs text-muted-foreground">Rent your space</div>
              </button>
            </div>
            {hostIntent ? (
              <p className="text-xs text-muted-foreground">
                Host is preselected for listing your space. You can switch to Driver if you only
                want to park.
              </p>
            ) : null}
            <ValidatedField
              label="Name"
              value={name}
              onChange={setName}
              schema={nameSchema}
              format={formatName}
              required
            />
            <ValidatedField
              label="Phone"
              value={phone}
              onChange={(v) => setPhone(formatDigits(v, 10))}
              schema={phoneSchema}
              type="tel"
              inputMode="numeric"
              formatOnBlur={(v) => formatDigits(v, 10)}
              required
            />
          </>
        )}
        <ValidatedField
          label="Email"
          type="email"
          value={email}
          onChange={setEmail}
          schema={emailSchema}
          required
        />
        {!otpMode && (
          <ValidatedField
            label="Password"
            type="password"
            value={password}
            onChange={setPassword}
            schema={passwordSchema}
            required
          />
        )}
        {otpMode && otpSent && (
          <ValidatedField
            label="6-digit code"
            value={otp}
            onChange={(v) => setOtp(formatDigits(v, 6))}
            schema={otpSchema}
            inputMode="numeric"
            required
          />
        )}

        {mode === "signin" && !otpMode && (
          <button
            type="button"
            onClick={forgotPassword}
            className="block text-sm font-semibold text-primary"
          >
            Forgot password?
          </button>
        )}

        {mode === "signup" && (
          <label className="flex items-start gap-2 text-xs text-muted-foreground">
            <input
              type="checkbox"
              checked={tos}
              onChange={(e) => setTos(e.target.checked)}
              className="mt-0.5 accent-primary"
            />
            <span>
              I agree to the Usop Terms of Service and Privacy Policy, and understand parking is at
              my own risk.
            </span>
          </label>
        )}

        <button
          disabled={loading || !formValid}
          className="w-full rounded-2xl bg-primary py-4 font-bold text-primary-foreground disabled:opacity-60"
        >
          {loading
            ? "…"
            : mode === "signup"
              ? hostIntent
                ? "Create host account"
                : "Create account"
              : otpMode
                ? otpSent
                  ? "Verify code"
                  : "Send code"
                : "Sign in"}
        </button>

        <div className="flex items-center gap-3 py-1">
          <div className="h-px flex-1 bg-border" />
          <span className="text-[11px] uppercase font-semibold text-muted-foreground">or</span>
          <div className="h-px flex-1 bg-border" />
        </div>

        <button
          type="button"
          onClick={signInWithGoogle}
          disabled={loading}
          className="w-full rounded-2xl border border-border bg-card py-3.5 font-bold flex items-center justify-center gap-2 disabled:opacity-60"
        >
          <svg viewBox="0 0 24 24" className="w-4 h-4" aria-hidden="true">
            <path
              fill="#4285F4"
              d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92a5.06 5.06 0 0 1-2.2 3.32v2.76h3.57c2.08-1.92 3.27-4.74 3.27-8.09Z"
            />
            <path
              fill="#34A853"
              d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.76c-.99.66-2.26 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84A11 11 0 0 0 12 23Z"
            />
            <path
              fill="#FBBC05"
              d="M5.84 14.11a6.6 6.6 0 0 1 0-4.22V7.05H2.18a11 11 0 0 0 0 9.9l3.66-2.84Z"
            />
            <path
              fill="#EA4335"
              d="M12 4.75c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 1.46 14.96.5 12 .5A11 11 0 0 0 2.18 7.05l3.66 2.84c.87-2.6 3.3-4.14 6.16-4.14Z"
            />
          </svg>
          Continue with Google
        </button>

        {otpMode && otpSent && (
          <button
            type="button"
            onClick={() => {
              setOtpSent(false);
              setOtp("");
            }}
            className="w-full text-sm text-muted-foreground py-1"
          >
            Use a different email
          </button>
        )}

        <button
          type="button"
          onClick={() => {
            setMode(mode === "signup" ? "signin" : "signup");
            setOtpSent(false);
            setOtp("");
          }}
          className="w-full text-sm text-muted-foreground py-2"
        >
          {mode === "signup" ? "Have an account? Sign in" : "New here? Create account"}
        </button>
      </form>
    </div>
  );
}
