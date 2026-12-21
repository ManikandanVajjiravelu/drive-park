-- 0028: arrival reminders — one reminder per settled upcoming booking.
--
-- Claims rows atomically so overlapping cron runs (every 5 minutes, plus retries) cannot
-- send the same reminder twice: reminder_sent_at is stamped in the same UPDATE that
-- selects the rows. A failed email keeps the claim (reminder_sent_at stays set): the run
-- reports it as failed and never retries, so drivers cannot be spammed.
--
-- "Due" = status upcoming (not active/completed/cancelled/disputed), start_time inside
-- [now_ts + 20 minutes, now_ts + 40 minutes], and settled = public.reservation_balance(id) >= 0
-- (captured payments minus refunds cover the billed price; free bookings count as settled).
-- That is the same "settled" rule advance_reservations() uses (0008/0015), and it also
-- excludes pre-hold legacy unpaid rows, which only payment_expires_at would miss.
--
-- No index is added: the table is small and the claim runs at most every 5 minutes; the
-- reminder_sent_at IS NULL + start_time window scan is bounded by the one-minute lifecycle
-- job's existing workload. Add a partial index only if reservations grows enough to matter.
--
-- Called only through the reminders cron route via service_role.
-- Additive and safe to run twice.

ALTER TABLE public.reservations ADD COLUMN IF NOT EXISTS reminder_sent_at timestamptz;
COMMENT ON COLUMN public.reservations.reminder_sent_at IS
  'Set when the arrival reminder was claimed (email + in-app); never cleared, so one reminder per booking.';

CREATE OR REPLACE FUNCTION public.claim_due_reminders(now_ts timestamptz)
RETURNS TABLE (
  id uuid,
  driver_id uuid,
  slot_id uuid,
  start_time timestamptz,
  end_time timestamptz,
  slot_name text,
  slot_area text
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  RETURN QUERY
  WITH claimed AS (
    UPDATE public.reservations r
       SET reminder_sent_at = now()
      FROM public.slots s
     WHERE s.id = r.slot_id
       AND r.reminder_sent_at IS NULL
       AND r.status = 'upcoming'
       AND public.reservation_balance(r.id) >= 0
       AND r.start_time BETWEEN now_ts + interval '20 minutes'
                            AND now_ts + interval '40 minutes'
    RETURNING r.id, r.driver_id, r.slot_id, r.start_time, r.end_time,
              s.name AS slot_name, s.approx_area AS slot_area
  )
  SELECT c.id, c.driver_id, c.slot_id, c.start_time, c.end_time, c.slot_name, c.slot_area
    FROM claimed c
   ORDER BY c.start_time, c.id;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.claim_due_reminders(timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_due_reminders(timestamptz) TO service_role;

-- PostgREST must see the new RPC immediately (same reason as 0025's rl_hit).
NOTIFY pgrst, 'reload schema';
