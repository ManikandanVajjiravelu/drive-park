import { createFileRoute } from "@tanstack/react-router";
import { envPresence, tokenMatches } from "@/lib/health-config";

const JSON_HEADERS = { "content-type": "application/json", "cache-control": "no-store" };
const NO_STORE = { "cache-control": "no-store" };

// Uptime probe: no secrets, no database access.
//
//   no x-health-token header                -> 200 { status, time }   (public probe)
//   header + HEALTH_TOKEN configured + match -> 200 { status, time, config: booleans }
//   header present but wrong, or no HEALTH_TOKEN configured -> 404, empty body
//
// The detailed view is only reachable with the right token; a wrong header gets the
// same empty 404 as any missing route, so the detailed endpoint is not advertised.
export const Route = createFileRoute("/api/public/health")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const time = new Date().toISOString();
        const expected = process.env.HEALTH_TOKEN?.trim();
        const provided = request.headers.get("x-health-token");

        if (Boolean(expected) && tokenMatches(provided, expected)) {
          return new Response(
            JSON.stringify({ status: "ok", time, config: envPresence(process.env) }),
            { headers: JSON_HEADERS },
          );
        }

        if (provided !== null) {
          return new Response(null, { status: 404, headers: NO_STORE });
        }

        return new Response(JSON.stringify({ status: "ok", time }), { headers: JSON_HEADERS });
      },
    },
  },
});
