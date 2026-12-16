import { createFileRoute } from "@tanstack/react-router";
import { createServerClient } from "@supabase/ssr";
import { getCookies } from "@tanstack/react-start/server";
import type { Database } from "@/integrations/supabase/types";
import { authErrorUrl, safeNextPath } from "@/lib/safe-next";
import { serializeCookie, type CookieSerializeOptions } from "@/lib/cookies";

type PendingCookie = { name: string; value: string; options?: CookieSerializeOptions };

/**
 * A redirect that carries its own cookies.
 *
 * The framework merges cookies set through `setCookie` into responses it produces; it
 * is not documented to do that for a `Response` we construct. Rather than rely on it,
 * every cookie is attached here as an explicit `Set-Cookie` header.
 */
function redirectTo(location: string, cookies: PendingCookie[] = []): Response {
  const headers = new Headers({ Location: location });
  for (const cookie of cookies) {
    headers.append("Set-Cookie", serializeCookie(cookie.name, cookie.value, cookie.options));
  }
  return new Response(null, { status: 302, headers });
}

/**
 * OAuth/PKCE callback. Supabase returns a one-time code and the code_verifier cookie
 * written by createBrowserClient; this server route exchanges it so the resulting
 * session cookies are readable by middleware on the next request.
 */
export const Route = createFileRoute("/auth/callback")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const url = new URL(request.url);
        const code = url.searchParams.get("code");
        const providerError = url.searchParams.get("error");
        // Only ever a same-origin path; anything else falls back to the map.
        const safeNext = safeNextPath(url.searchParams.get("next")) ?? "/map";

        if (providerError || !code) {
          console.warn(
            `[auth] oauth callback: ${providerError ? "oauth-error" : "missing-code"}`,
          );
          return redirectTo(authErrorUrl("oauth", safeNext));
        }

        const supabaseUrl = process.env.SUPABASE_URL ?? "http://127.0.0.1:54321";
        const supabaseKey = process.env.SUPABASE_PUBLISHABLE_KEY ?? "public-anon-key";

        // Collected instead of written: nothing can apply them to our own Response.
        const collected: PendingCookie[] = [];

        try {
          const supabase = createServerClient<Database>(supabaseUrl, supabaseKey, {
            cookies: {
              getAll: () => Object.entries(getCookies()).map(([name, value]) => ({ name, value })),
              setAll: (cookies) => {
                collected.push(...cookies);
              },
            },
          });

          const { error } = await supabase.auth.exchangeCodeForSession(code);
          if (error) {
            console.warn("[auth] oauth callback: exchange-failed");
            return redirectTo(authErrorUrl("callback", safeNext));
          }

          // A "successful" exchange that produced no session cookie would leave the
          // app silently signed out; surface that instead of redirecting into a guard
          // bounce with no error. Match the session cookie itself — setAll can also
          // carry PKCE verifier cleanup cookies whose names merely start with "sb-".
          const hasSessionCookie = collected.some(
            (cookie) =>
              /^sb-.*-auth-token(?:\.\d+)?$/.test(cookie.name) && cookie.value.length > 0,
          );
          if (!hasSessionCookie) {
            console.warn("[auth] oauth callback: no-session-cookie");
            return redirectTo(authErrorUrl("callback", safeNext));
          }

          return redirectTo(safeNext, collected);
        } catch {
          console.warn("[auth] oauth callback: exchange-threw");
          return redirectTo(authErrorUrl("callback", safeNext));
        }
      },
    },
  },
});
