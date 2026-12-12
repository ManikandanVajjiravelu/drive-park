import { createFileRoute } from "@tanstack/react-router";
import { createServerClient } from "@supabase/ssr";
import { getCookies, setCookie } from "@tanstack/react-start/server";
import type { Database } from "@/integrations/supabase/types";

const redirect = (to: string) => new Response(null, { status: 302, headers: { location: to } });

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
        if (providerError || !code) return redirect("/auth?error=oauth");

        const supabaseUrl = process.env.SUPABASE_URL ?? "http://127.0.0.1:54321";
        const supabaseKey = process.env.SUPABASE_PUBLISHABLE_KEY ?? "public-anon-key";

        const supabase = createServerClient<Database>(supabaseUrl, supabaseKey, {
          cookies: {
            getAll: () => Object.entries(getCookies()).map(([name, value]) => ({ name, value })),
            setAll: (cookies) =>
              cookies.forEach(({ name, value, options }) => setCookie(name, value, options)),
          },
        });

        const { error } = await supabase.auth.exchangeCodeForSession(code);
        if (error) return redirect("/auth?error=callback");

        return redirect("/map");
      },
    },
  },
});
