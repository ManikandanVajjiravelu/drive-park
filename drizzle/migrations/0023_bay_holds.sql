-- Cinema bay view, Phase 3: the five-minute advisory hold ("soft lock").
--
-- A hold is a UI-level courtesy, never inventory: it makes two drivers tapping the same
-- bay race visibly instead of silently, and it expires on its own. The booking itself is
-- still decided by createBooking() and the reservation overlap guard, which are untouched.
--
-- held_by is required alongside held_until: without it we cannot tell our own hold from
-- someone else's, cannot renew our own, and cannot release it. It is an internal uuid,
-- not PII.

ALTER TABLE public.slots
  ADD COLUMN IF NOT EXISTS held_until timestamptz,
  ADD COLUMN IF NOT EXISTS held_by    uuid REFERENCES auth.users(id) ON DELETE SET NULL;

ALTER TABLE public.slots DROP CONSTRAINT IF EXISTS slots_hold_pair_check;
ALTER TABLE public.slots ADD CONSTRAINT slots_hold_pair_check
  CHECK ((held_until IS NULL AND held_by IS NULL) OR (held_until IS NOT NULL AND held_by IS NOT NULL));

-- Slots use column-level SELECT grants (0000_security_hardening.sql), and neither the
-- 0021 bay columns nor the hold columns are in that list. Without this grant every bay
-- query fails with "permission denied for table slots", including for the owner.
GRANT SELECT (bay_row, bay_col, bay_label, held_until, held_by)
  ON public.slots TO authenticated;

-- Realtime publications here carry an explicit column list, so an UPDATE that changes
-- only held_until is not published unless the column is listed.
--
-- Do NOT use ALTER PUBLICATION ... SET TABLE: it replaces the whole table list and drops
-- reservations/notifications from Realtime (the exact bug 0004 caused and 0006 repaired).
-- Drop and re-add this one table instead, preserving every other member.
ALTER PUBLICATION supabase_realtime DROP TABLE public.slots;
ALTER PUBLICATION supabase_realtime ADD TABLE public.slots (
  id, owner_id, name, approx_area, lat, lng, hourly_rate, daily_rate, monthly_rate, status,
  vehicle_type, vehicle_size_limit, photos, rating, created_at, covered, cctv, disabled_access,
  height_limit_cm, width_limit_cm, cancellation_policy, archived, lot_id, slot_type, base_rate,
  is_available, approval_status, approval_note, approved_at,
  bay_row, bay_col, bay_label, held_until, held_by
);

-- Drivers may not UPDATE a slot (slots_update_owner is owner-only), so the claim runs in a
-- definer function that pins search_path and only ever touches the hold columns. The
-- guard_slot_write trigger ignores those columns, so approvals, pricing and ownership are
-- still untouchable from here.
--
-- The WHERE clause is the atomic claim: free, expired, or already ours. Returns the new
-- held_until, or NULL when the bay is not claimable.
CREATE OR REPLACE FUNCTION public.hold_bay(_slot_id uuid)
RETURNS timestamptz
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  UPDATE public.slots
     SET held_until = now() + interval '5 minutes',
         held_by    = auth.uid()
   WHERE id = _slot_id
     AND auth.uid() IS NOT NULL
     AND approval_status = 'approved'
     AND archived = false
     AND is_available = true
     AND (held_until IS NULL OR held_until < now() OR held_by = auth.uid())
  RETURNING held_until;
$$;

REVOKE ALL ON FUNCTION public.hold_bay(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.hold_bay(uuid) TO authenticated;

-- Only the holder can release; safe to call after navigation or on unmount.
CREATE OR REPLACE FUNCTION public.release_bay(_slot_id uuid)
RETURNS void
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  UPDATE public.slots
     SET held_until = NULL,
         held_by    = NULL
   WHERE id = _slot_id
     AND held_by = auth.uid();
$$;

REVOKE ALL ON FUNCTION public.release_bay(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.release_bay(uuid) TO authenticated;

-- A confirmed booking clears the advisory hold in the same transaction. Done in the
-- database so bookings.server.ts needs no change and no client can skip it.
CREATE OR REPLACE FUNCTION public.clear_bay_hold_on_booking()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  UPDATE public.slots
     SET held_until = NULL,
         held_by    = NULL
   WHERE id = NEW.slot_id;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS clear_bay_hold_on_booking ON public.reservations;
CREATE TRIGGER clear_bay_hold_on_booking
  AFTER INSERT ON public.reservations
  FOR EACH ROW EXECUTE FUNCTION public.clear_bay_hold_on_booking();
