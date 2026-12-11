-- Fix the per-key rate limiter introduced in 0001_money_handling.sql.
--
-- Two defects made every call raise 42P10 and, once that was fixed, silently fail open:
--   1. it inferred ON CONFLICT (user_id, bucket) while the primary key is
--      (user_id, bucket, window_start);
--   2. it inserted now() as window_start, so every call was a new key and count never
--      exceeded 1.
--
-- This migration also aligns the stored key with the text key the app sends
-- ("ip:<addr>" for guests, a profile uuid for signed-in users). Live has already been
-- altered manually; the USING cast is a no-op there and makes a fresh database correct.

alter table public.rate_limits
  alter column user_id type text using user_id::text;

-- 0001 created a uuid-argument overload. CREATE OR REPLACE cannot change argument
-- types, so drop it explicitly; otherwise the database keeps two rl_hit overloads.
drop function if exists public.rl_hit(uuid, text, integer, integer);

create or replace function public.rl_hit(
  _user_id text, _bucket text, _limit integer, _window_s integer
) returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  w timestamptz := to_timestamp(floor(extract(epoch from now()) / _window_s) * _window_s);
  c integer;
begin
  insert into public.rate_limits (user_id, bucket, window_start, count)
  values (_user_id, _bucket, w, 1)
  on conflict (user_id, bucket, window_start)
    do update set count = public.rate_limits.count + 1
  returning count into c;

  delete from public.rate_limits
  where window_start < now() - interval '1 hour'
    and user_id = _user_id;

  return c <= _limit;
end;
$$;

revoke execute on function public.rl_hit(text, text, integer, integer)
  from public, anon, authenticated;
grant execute on function public.rl_hit(text, text, integer, integer)
  to service_role;

notify pgrst, 'reload schema';
