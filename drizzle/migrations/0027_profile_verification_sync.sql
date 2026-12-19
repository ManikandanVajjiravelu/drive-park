-- 0027: owner_documents is the single source of truth for host verification.
--
-- profiles.verified / verification_status / verification_note used to be toggled by hand
-- from the profile and admin screens. They now mirror owner_documents (0011): an owner is
-- verified only when the latest id_proof and the latest ownership_proof are both approved.
-- The trigger function is SECURITY DEFINER, so guard_profile_write() (0000) sees a privileged
-- current_user and allows the projection write; no RLS or guard change is needed.
-- Additive and safe to run twice.

create or replace function public.owner_verification_state(_owner uuid)
returns table (verified boolean, verification_status text)
language sql
stable
security definer
set search_path = public
as $$
  with latest as (
    select distinct on (d.kind) d.kind, d.status
      from public.owner_documents d
     where d.owner_id = _owner
       and d.kind in ('id_proof', 'ownership_proof')
     order by d.kind, d.created_at desc, d.id desc
  ),
  state as (
    select public.owner_documents_approved(_owner) as verified
  )
  select
    s.verified,
    case
      when s.verified then 'approved'
      when exists (select 1 from latest where latest.status = 'rejected') then 'rejected'
      when exists (select 1 from latest where latest.status = 'pending') then 'pending'
      else 'unverified'
    end as verification_status
  from state s
$$;

revoke all on function public.owner_verification_state(uuid) from public, anon, authenticated;
grant execute on function public.owner_verification_state(uuid) to service_role;

create or replace function public.sync_profile_verification_from_documents()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  _owner uuid := coalesce(NEW.owner_id, OLD.owner_id);
  _state record;
begin
  select * into _state from public.owner_verification_state(_owner);

  update public.profiles p
     set verified = _state.verified,
         verification_status = _state.verification_status::public.verification_status,
         verification_note = null
   where p.user_id = _owner;

  return null;
end $$;

revoke execute on function public.sync_profile_verification_from_documents() from public, anon, authenticated;
grant execute on function public.sync_profile_verification_from_documents() to service_role;

-- Fires on insert and whenever a document's owner or status changes. Note-only edits do
-- not fire this trigger and never touch profiles.
drop trigger if exists sync_profile_verification_trg on public.owner_documents;
create trigger sync_profile_verification_trg
  after insert or update of owner_id, status on public.owner_documents
  for each row execute function public.sync_profile_verification_from_documents();

-- One-time (and re-runnable) backfill. Hand-verified accounts without approved documents
-- become unverified: documents are now the only meaning of "verified".
create or replace function public.backfill_profile_verification()
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  n integer;
begin
  update public.profiles p
     set (verified, verification_status, verification_note) = (
       select s.verified,
              s.verification_status::public.verification_status,
              null::text
         from public.owner_verification_state(p.user_id) s
     );
  get diagnostics n = row_count;
  return n;
end $$;

revoke all on function public.backfill_profile_verification() from public, anon, authenticated;
grant execute on function public.backfill_profile_verification() to service_role;

select public.backfill_profile_verification();
