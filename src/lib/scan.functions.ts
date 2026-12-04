import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import type { Reservation } from "@/lib/queries";
import { SCAN_PASS_MAX_TOKEN_LENGTH, scanPassExpiry } from "./scan-pass";

type ReservationStatus = Reservation["status"];

/** What a guard sees. No address, no exact coordinates, no phone, no email. */
export type ScanPassView = {
  slotName: string;
  area: string;
  plate: string | null;
  driverFirstName: string | null;
  startsAt: string;
  endsAt: string;
  status: ReservationStatus;
};

export type ScanPassResult =
  | { kind: "valid"; pass: ScanPassView }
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
 */
export const scanPassLookup = createServerFn({ method: "POST" })
  .inputValidator((data: unknown) => tokenInput.parse(data))
  .handler(async ({ data }): Promise<ScanPassResult> => {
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
    if (reservation.status === "cancelled") return { kind: "cancelled" };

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
      pass: {
        slotName: slot?.name ?? "Parking space",
        area: slot?.approx_area ?? "",
        plate: reservation.vehicle_plate,
        driverFirstName: driver?.name?.trim().split(/\s+/)[0] || null,
        startsAt: reservation.start_time,
        endsAt: reservation.end_time,
        status: reservation.status,
      },
    };
  });
