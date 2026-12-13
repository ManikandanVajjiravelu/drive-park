import { createFileRoute } from "@tanstack/react-router";
import { createServerClient } from "@supabase/ssr";
import { getCookies } from "@tanstack/react-start/server";
import type { Database } from "@/integrations/supabase/types";
import { safeNextPath } from "@/lib/safe-next";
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
        const nextPath = safeNextPath(url.searchParams.get("next")) ?? "/map";

        if (providerError || !code) return redirectTo("/auth?error=oauth");

        const supabaseUrl = process.env.SUPABASE_URL ?? "http://127.0.0.1:54321";
        const supabaseKey = process.env.SUPABASE_PUBLISHABLE_KEY ?? "public-anon-key";

        // Collected instead of written: nothing can apply them to our own Response.
        const collected: PendingCookie[] = [];

        const supabase = createServerClient<Database>(supabaseUrl, supabaseKey, {
          cookies: {
            getAll: () => Object.entries(getCookies()).map(([name, value]) => ({ name, value })),
            setAll: (cookies) => {
              collected.push(...cookies);
            },
          },
        });

        const { error } = await supabase.auth.exchangeCodeForSession(code);
        // On failure the cookies may be half-written; start the sign-in over instead.
        if (error) return redirectTo("/auth?error=callback");

        return redirectTo(nextPath, collected);
      },
    },
  },
});
