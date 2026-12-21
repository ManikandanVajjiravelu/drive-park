import { createFileRoute } from "@tanstack/react-router";

// Arrival reminders: one email + one in-app notification per settled upcoming booking
// whose start is 20–40 minutes away. Triggered by .github/workflows/cron.yml with
// `Authorization: Bearer <internal token>` (internal_tokens.name = 'reminders_cron').
//
// Order matters: token check first (401), then RESEND_API_KEY (503 without claiming),
// then the atomic claim + best-effort notify. No token, email or reservation detail is
// logged or returned.
const NO_STORE = { "Cache-Control": "no-store" };

export const Route = createFileRoute("/api/public/cron/reminders")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const header = request.headers.get("authorization") ?? "";
        const token = header.startsWith("Bearer ") ? header.slice(7).trim() : "";
        if (!token) return new Response("Unauthorized", { status: 401, headers: NO_STORE });

        const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
        const { data: ok, error } = await supabaseAdmin.rpc("verify_internal_token", {
          _name: "reminders_cron",
          _token: token,
        });
        if (error || ok !== true) {
          return new Response("Unauthorized", { status: 401, headers: NO_STORE });
        }

        if (!(process.env.RESEND_API_KEY ?? "").trim()) {
          return Response.json(
            { ok: false, error: "email_not_configured" },
            { status: 503, headers: NO_STORE },
          );
        }

        const { runArrivalReminders } = await import("@/lib/reminders.server");
        const out = await runArrivalReminders();
        if (!out.ok) {
          return Response.json(
            { ok: false, error: "claim_failed" },
            { status: 500, headers: NO_STORE },
          );
        }
        return Response.json(
          { ok: true, claimed: out.claimed, sent: out.sent, failed: out.failed },
          { headers: NO_STORE },
        );
      },
    },
  },
});
