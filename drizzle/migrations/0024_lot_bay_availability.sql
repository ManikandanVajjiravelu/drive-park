-- Cinema bay view, Phase 3b: availability for a specific booking window.
--
-- The grid used to read slots.status / is_available, which are host flags — a driver's
-- reservation never changes them, so a booked bay still looked available. Availability for
-- a window is derived from reservations, and a driver's RLS cannot read other drivers'
-- reservations, so this must run with definer rights.
--
-- Mirrors quoteFromData()'s order exactly:
--   past -> slot flags -> host "full" flag -> bookings
-- Reasons use the same vocabulary as QuoteReason ("ok", "past", "unavailable", "booked").
-- Weekly opening hours ("closed") are applied client-side with checkWithinHours(), because
-- that logic (overnight windows, closed days, IST) already exists in TypeScript.

create index if not exists reservations_slot_window_idx
  on public.reservations (slot_id, start_time, end_time)
  where status <> 'cancelled';

create or replace function public.lot_bay_availability(
  _lot_id uuid,
  _start timestamptz,
  _end timestamptz,
  _now timestamptz default now()
)
returns table (slot_id uuid, available boolean, reason text)
language sql
stable
security definer
set search_path = public
as $$
  with bays as (
    select
      s.id,
      (_start < _now - interval '5 minutes') as is_past,
      (s.approval_status <> 'approved' or s.archived or not s.is_available) as is_unavailable,
      (s.status <> 'open' and _start < _now + interval '2 hours') as is_full_flagged,
      exists (
        select 1
        from public.reservations r
        where r.slot_id = s.id
          and r.status <> 'cancelled'
          -- An unpaid hold whose window elapsed no longer blocks (quote.ts blocksWindow).
          and (r.payment_expires_at is null or r.payment_expires_at > _now)
          and r.start_time < _end
          and r.end_time > _start
      ) as is_booked
    from public.slots s
    where s.lot_id = _lot_id
      and _end > _start
  )
  select
    id as slot_id,
    not (is_past or is_unavailable or is_full_flagged or is_booked) as available,
    case
      when is_past then 'past'
      when is_unavailable then 'unavailable'
      when is_full_flagged then 'unavailable'
      when is_booked then 'booked'
      else 'ok'
    end as reason
  from bays;
$$;

comment on function public.lot_bay_availability(uuid, timestamptz, timestamptz, timestamptz) is
  'Per-bay availability for a lot and booking window. Mirrors quoteFromData: past, slot flags, host full flag, overlapping reservations. Returns no rows for an invalid window.';

-- Drivers must be able to call it, but never read reservations directly.
revoke all on function public.lot_bay_availability(uuid, timestamptz, timestamptz, timestamptz)
  from public, anon;
grant execute on function public.lot_bay_availability(uuid, timestamptz, timestamptz, timestamptz)
  to authenticated, service_role;
