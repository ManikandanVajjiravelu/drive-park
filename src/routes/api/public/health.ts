import { createFileRoute } from "@tanstack/react-router";
import { envPresence } from "@/lib/health-config";

// Uptime probe: no secrets, no database access. Booleans only — never a value.
export const Route = createFileRoute("/api/public/health")({
  server: {
    handlers: {
      GET: async () =>
        new Response(
          JSON.stringify({
            status: "ok",
            time: new Date().toISOString(),
            config: envPresence(process.env),
          }),
          {
            headers: { "content-type": "application/json", "cache-control": "no-store" },
          },
        ),
    },
  },
});
