import { createServerFn } from "@tanstack/react-start";
import { getRequest } from "@tanstack/react-start/server";
import { searchWindowSchema } from "./bookings.schema";

/** "When do you need parking?" — availability and total price for each slot. */
export const searchSlotsForWindow = createServerFn({ method: "POST" })
  .validator((d: unknown) => searchWindowSchema.parse(d))
  .handler(async ({ data }) => {
    const { rateLimit, PaymentError } = await import("./payments.server");

    // Extract the user's IP address from Cloudflare headers
    const req = getRequest();
    const ip =
      req.headers.get("cf-connecting-ip") ??
      req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ??
      "unknown-guest";

    try {
      // Rate limit per IP, not per global string
      await rateLimit(`ip:${ip}`, "search_window");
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
