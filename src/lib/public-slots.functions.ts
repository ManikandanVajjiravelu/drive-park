import { createServerFn } from "@tanstack/react-start";
import { getRequest } from "@tanstack/react-start/server";
import { optionalSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { callerRateLimitKey } from "./rate-limit-key";
import type { PublicSlot } from "./public-slots";

/**
 * What a signed-out visitor may browse: approved, live, available spaces at their
 * approximate point. Never a private column (see the allow-list in ./public-slots.ts).
 *
 * Rate limiting reuses the `search_window` bucket: a public map load is a search, and
 * adding a bucket would mean editing refund-policy.ts, which this task must not touch.
 */
const DEFAULT_LIMIT = 100;

export const listPublicSlotsFn = createServerFn({ method: "POST" })
  .middleware([optionalSupabaseAuth])
  .inputValidator((input: unknown): { limit: number; lat?: number; lng?: number } => {
    const obj = (input ?? null) as { limit?: unknown; lat?: unknown; lng?: unknown } | null;
    const raw = obj?.limit;
    const limit =
      typeof raw === "number" && Number.isFinite(raw)
        ? Math.min(Math.max(Math.trunc(raw), 1), DEFAULT_LIMIT)
        : DEFAULT_LIMIT;

    const rawLat = obj?.lat;
    const rawLng = obj?.lng;
    const validLat =
      typeof rawLat === "number" && Number.isFinite(rawLat) && rawLat >= -90 && rawLat <= 90;
    const validLng =
      typeof rawLng === "number" && Number.isFinite(rawLng) && rawLng >= -180 && rawLng <= 180;

    return validLat && validLng ? { limit, lat: rawLat, lng: rawLng } : { limit };
  })
  .handler(async ({ data, context }): Promise<PublicSlot[]> => {
    const { rateLimit, PaymentError } = await import("./payments.server");

    const request = getRequest();
    const key = callerRateLimitKey({
      userId: context.userId,
      cfConnectingIp: request.headers.get("cf-connecting-ip"),
      xForwardedFor: request.headers.get("x-forwarded-for"),
    });

    try {
      await rateLimit(key, "search_window");
    } catch (e) {
      if (e instanceof PaymentError) throw new Error(e.message);
      throw new Error("Spaces are unavailable right now");
    }

    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { listPublicSlots } = await import("./public-slots.server");

    return listPublicSlots(supabaseAdmin, {
      lat: data.lat,
      lng: data.lng,
      limit: data.limit,
    });
  });
