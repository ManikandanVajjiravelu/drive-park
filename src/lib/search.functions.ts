import { createServerFn } from "@tanstack/react-start";
import { getRequest } from "@tanstack/react-start/server";
import { optionalSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { searchWindowSchema } from "./bookings.schema";
import { callerRateLimitKey } from "./rate-limit-key";

/** "When do you need parking?" — availability and total price for each slot. */
export const searchSlotsForWindow = createServerFn({ method: "POST" })
  .middleware([optionalSupabaseAuth])
  .inputValidator((d: unknown) => searchWindowSchema.parse(d))
  .handler(async ({ data, context }) => {
    const { rateLimit, PaymentError } = await import("./payments.server");

    // A signed-in caller keeps one bucket per user id across networks; guests are
    // bucketed per IP so one script can no longer lock out the whole app.
    const req = getRequest();
    const key = callerRateLimitKey({
      userId: context.userId,
      cfConnectingIp: req.headers.get("cf-connecting-ip"),
      xForwardedFor: req.headers.get("x-forwarded-for"),
    });

    try {
      await rateLimit(key, "search_window");
    } catch (e) {
      if (e instanceof PaymentError) throw new Error(e.message);
      throw new Error("Search is unavailable right now");
    }

    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { searchWindow } = await import("./search.server");
    try {
      return await searchWindow(supabaseAdmin, data);
    } catch (e) {
      console.error(e);
      throw new Error("Search failed. Please try again.");
    }
  });
