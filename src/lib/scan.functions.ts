import { createServerFn } from "@tanstack/react-start";
import { getRequest } from "@tanstack/react-start/server";
import { z } from "zod";
import {
  optionalSupabaseAuth,
  requireSupabaseAuth,
} from "@/integrations/supabase/auth-middleware";
import { callerRateLimitKey } from "./rate-limit-key";
import type { Reservation } from "@/lib/queries";
import {
  SCAN_PASS_MAX_TOKEN_LENGTH,
  buildScanPassView,
  classifyScanPassWindow,
  scanPassExpiry,
  type ScanPassViewBase,
} from "./scan-pass";

type ReservationStatus = Reservation["status"];

/** What a guard sees. No address, no exact coordinates, no phone, no email. */
export type ScanPassView = ScanPassViewBase<ReservationStatus>;

export type ScanPassResult =
  | { kind: "valid"; pass: ScanPassView }
  | { kind: "not_yet" }
  | { kind: "expired" }
  | { kind: "invalid" }
  | { kind: "cancelled" };

export type ScanPass = { token: string; expiresAt: string };

const reservationInput = z.object({ reservationId: z.string().uuid() });
const tokenInput = z.object({ token: z.string().min(1).max(SCAN_PASS_MAX_TOKEN_LENGTH) });

/**
 * The driver's own pass. Signed server-side and short-lived (booking end + grace) so the QR
 * cannot be edited into a pass for another booking. Unpaid holds get no pass: the space is
 * not guaranteed until it is paid for.
 */
export const getScanPass = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data: unknown) => reservationInput.parse(data))
  .handler(async ({ data, context }): Promise<ScanPass> => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: reservation, error } = await supabaseAdmin
      .from("reservations")
      .select("id, driver_id, status, end_time, payment_expires_at")
      .eq("id", data.reservationId)
      .maybeSingle();
    if (error) throw new Error("Could not load this booking");
    if (!reservation || reservation.driver_id !== context.userId)
      throw new Error("Booking not found");
    if (reservation.status === "cancelled") throw new Error("This booking is cancelled");
    if (reservation.payment_expires_at)
      throw new Error("Pay for this booking to get an entry pass");

    const expiresAtMs = scanPassExpiry(reservation.end_time);
    if (expiresAtMs == null) throw new Error("This booking has no usable end time");

    const { signScanPass } = await import("./scan-pass.server");
    let token: string;
    try {
      token = signScanPass(reservation.id, expiresAtMs);
    } catch {
      throw new Error("Entry passes are unavailable right now");
    }
    return { token, expiresAt: new Date(expiresAtMs).toISOString() };
  });

/**
 * Guard lookup. No login: the pass *is* the credential. Invalid and forged tokens collapse
 * into one answer, and only a correctly signed token can be reported as expired.
 *
 * Rate-limited per caller (user id when signed in, otherwise IP) on the existing
 * search_window bucket. The booking's functional window is start - 15 min through
 * end + 60 min; the signed token itself still lives for its 2 h grace, so the window
 * decision is what rejects an early or late scan.
 */
export const scanPassLookup = createServerFn({ method: "POST" })
  .middleware([optionalSupabaseAuth])
  .inputValidator((data: unknown) => tokenInput.parse(data))
  .handler(async ({ data, context }): Promise<ScanPassResult> => {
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
      throw new Error("Pass checks are unavailable right now");
    }

    const { verifyScanPass } = await import("./scan-pass.server");
    let verdict;
    try {
      verdict = verifyScanPass(data.token);
    } catch {
      // A missing signing secret is a configuration problem, not a bad pass.
      throw new Error("Pass checks are unavailable right now");
    }
    if (!verdict.ok)
      return verdict.reason === "expired" ? { kind: "expired" } : { kind: "invalid" };

    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: reservation, error } = await supabaseAdmin
      .from("reservations")
      .select("slot_id, driver_id, status, start_time, end_time, vehicle_plate")
      .eq("id", verdict.payload.reservationId)
      .maybeSingle();
    if (error) throw new Error("Pass checks are unavailable right now");
    if (!reservation) return { kind: "invalid" };

    const windowState = classifyScanPassWindow({
      status: reservation.status,
      startsAt: reservation.start_time,
      endsAt: reservation.end_time,
      now: Date.now(),
    });
    if (windowState === "cancelled") return { kind: "cancelled" };
    if (windowState === "not_yet") return { kind: "not_yet" };
    if (windowState === "expired") return { kind: "expired" };
    if (windowState !== "valid") return { kind: "invalid" };

    const [{ data: slot }, { data: driver }] = await Promise.all([
      supabaseAdmin
        .from("slots")
        .select("name, approx_area")
        .eq("id", reservation.slot_id)
        .maybeSingle(),
      supabaseAdmin
        .from("profiles")
        .select("name")
        .eq("user_id", reservation.driver_id)
        .maybeSingle(),
    ]);

    return {
      kind: "valid",
      pass: buildScanPassView({ reservation, slot, driver }),
    };
  });
