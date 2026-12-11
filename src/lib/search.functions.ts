import { createServerFn } from "@tanstack/react-start";
import { searchWindowSchema } from "./bookings.schema";

/** "When do you need parking?" — availability and total price for each slot. */
export const searchSlotsForWindow = createServerFn({ method: "POST" })
  .validator((d: unknown) => searchWindowSchema.parse(d))
  .handler(async ({ data, context }) => {
    const { rateLimit, PaymentError } = await import("./payments.server");
    // When no middleware is attached, context is typed as never.
    // Cast to access userId safely for guest users.
    const ctx = context as { userId?: string } | undefined;
    const userId = ctx?.userId ?? "guest-search";

    try {
      await rateLimit(userId, "search_window");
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
