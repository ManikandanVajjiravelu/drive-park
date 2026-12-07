/**
 * Tell a host that a booking on their space is confirmed (paid, or free).
 *
 * Deliberately server-only and deliberately best-effort: a missing notification must never
 * fail a booking or a payment. Fired at the point the booking becomes guaranteed — payment
 * capture, a late-payment restore, or a ₹0 booking at creation — never on an unpaid hold,
 * so hosts are not spammed by holds that expire in 15 minutes.
 */
import { hostBookingNotice } from "@/lib/host-notify";

export async function notifyHostOfBooking(reservationId: string): Promise<void> {
  try {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

    const { data: reservation } = await supabaseAdmin
      .from("reservations")
      .select("id, slot_id, start_time, end_time, total_price, grand_total, vehicle_plate, status")
      .eq("id", reservationId)
      .maybeSingle();
    if (!reservation || reservation.status === "cancelled") return;

    const { data: slot } = await supabaseAdmin
      .from("slots")
      .select("owner_id, name, approx_area")
      .eq("id", reservation.slot_id)
      .maybeSingle();
    if (!slot) return;

    const notice = hostBookingNotice({
      slotName: slot.name,
      area: slot.approx_area,
      plate: reservation.vehicle_plate,
      startsAtIso: reservation.start_time,
      endsAtIso: reservation.end_time,
      totalRupees: Number(reservation.grand_total ?? reservation.total_price ?? 0),
    });

    await supabaseAdmin.from("notifications").insert({
      user_id: slot.owner_id,
      type: "booking",
      title: notice.title,
      body: notice.body,
      link: "/bookings",
    });

    // Email is optional: no provider key, no verified domain or no owner address simply
    // means the in-app notification is the only channel.
    try {
      const { data: owner } = await supabaseAdmin.auth.admin.getUserById(slot.owner_id);
      const email = owner?.user?.email;
      if (email) {
        const { sendTemplateEmail } = await import("@/lib/email-templates/send-email");
        await sendTemplateEmail("host-new-booking", email, {
          // One host email per reservation, even if a webhook and a verify race.
          idempotencyKey: `host-booking-${reservation.id}`,
          templateData: notice.email,
        });
      }
    } catch {
      // Swallowed on purpose: email must not affect the booking.
    }
  } catch {
    // Swallowed on purpose: notification must not affect the booking.
  }
}
