-- Backstop only: extendBooking() in src/lib/bookings.server.ts refuses to move end_time unless the
-- booking is settled (or the extension is free). That TypeScript gate is the enforcement, because
-- extendBooking writes as service_role; this trigger catches a write that bypasses it, e.g. a driver
-- PATCHing public.reservations over PostgREST with their own JWT.
--
-- Invoker rights on purpose: under SECURITY DEFINER current_user is the owner, is_privileged() is
-- always true, and the guard silently disables itself.
--
-- Indexes: the settlement check reads payments/refunds by reservation_id on every extension, so keep
-- both lookups indexed.
create index if not exists payments_reservation_idx on payments (reservation_id);
create index if not exists refunds_reservation_idx on refunds (reservation_id);

create or replace function public.guard_extension_unpaid()
returns trigger language plpgsql set search_path = public as $$
begin
  if is_privileged() then return new; end if;

  begin
    if (new.end_time > old.end_time or new.start_time < old.start_time)
       and reservation_balance(old.id) < -1000 then
      raise exception 'END_TIME_UNPAID';
    end if;
  exception when insufficient_privilege then
    -- reservation_balance() is revoked from anon/authenticated, so an unprivileged caller cannot be
    -- checked at all: refuse the move with the same business error instead of leaking a
    -- "permission denied for function" message.
    raise exception 'END_TIME_UNPAID';
  end;

  return new;
end $$;

drop trigger if exists guard_extension_unpaid on public.reservations;
create trigger guard_extension_unpaid before update of end_time, start_time on public.reservations
  for each row execute function public.guard_extension_unpaid();

-- Mirrors the other guard functions: callable only by roles that may already bypass it.
revoke execute on function public.guard_extension_unpaid() from public, anon, authenticated;