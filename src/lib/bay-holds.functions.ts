import { createServerFn } from "@tanstack/react-start";
import type { SupabaseClient } from "@supabase/supabase-js";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function slotIdOf(input: unknown): { slotId: string } {
  const slotId = (input as { slotId?: unknown } | null)?.slotId;
  if (typeof slotId !== "string" || !UUID.test(slotId)) {
    throw new Error("A valid slotId is required");
  }
  return { slotId };
}

/**
 * The generated Database types predate migration 0023, so the typed client does not know
 * hold_bay/release_bay. This narrow adapter keeps the call sites typed without `any`.
 */
type RpcResult = { data: unknown; error: { message: string } | null };
type UntypedRpc = (fn: string, args: Record<string, unknown>) => Promise<RpcResult>;

function rpc(client: SupabaseClient): UntypedRpc {
  return client.rpc as unknown as UntypedRpc;
}

/**
 * Claim a bay's five-minute advisory hold. The database decides: hold_bay() claims
 * atomically and returns the new expiry, or null when the bay is taken, unavailable or
 * already held by someone else. This is a courtesy lock, not inventory — createBooking()
 * and the reservation overlap guard remain the only authority on the booking itself.
 */
export const holdBay = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(slotIdOf)
  .handler(
    async ({
      data,
      context,
    }): Promise<
      { ok: true; heldUntil: string } | { ok: false; reason: "taken" | "unavailable" }
    > => {
      const { data: heldUntil, error } = await rpc(context.supabase)("hold_bay", {
        _slot_id: data.slotId,
      });
      if (error) throw new Error(error.message);
      if (typeof heldUntil !== "string" || !heldUntil) {
        return { ok: false, reason: "taken" };
      }
      return { ok: true, heldUntil };
    },
  );

/**
 * Release the caller's own hold (the RPC clears only rows where held_by = auth.uid()).
 * Called from an unmount cleanup, so it never throws and never blocks navigation.
 */
export const releaseBay = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(slotIdOf)
  .handler(async ({ data, context }): Promise<{ ok: true }> => {
    try {
      await rpc(context.supabase)("release_bay", { _slot_id: data.slotId });
    } catch {
      // A hold expires on its own; failing to release it is harmless.
    }
    return { ok: true };
  });
