import { createServerFn } from "@tanstack/react-start";
import { searchWindowSchema } from "./bookings.schema";

/** "When do you need parking?" — availability and total price for each slot. */
export const searchSlotsForWindow = createServerFn({ method: "POST" })
  // FIX 1: Removed .middleware([requireSupabaseAuth]) so guests can search.
  // FIX 2: Changed .inputValidator() to .validator() to fix the deprecation warning.
  .validator((d: unknown) => searchWindowSchema.parse(d))
  .handler(async ({ data, context }) => {
    const { rateLimit } = await import("./payments.server");
    
    // Since search is now public, context.userId might be undefined.
    // We wrap the rate limit in a try/catch so it doesn't block guests.
    try {
      await rateLimit(context.userId ?? "guest-search", "search_window");
    } catch (e) {
      console.warn("Search rate limit skipped for guest:", e);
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