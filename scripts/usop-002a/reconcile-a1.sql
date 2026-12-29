-- USOP-002A/002B: reconciled A1 manual cancellation — CONTROLLED ONE-OFF, NOT A MIGRATION.
--
-- Run only through scripts/apply-sql.mjs with an explicit target and one-off mode:
--   node scripts/apply-sql.mjs --target=test --file scripts/usop-002a/reconcile-a1.sql
--   node scripts/apply-sql.mjs --target=prod --confirm-production --file scripts/usop-002a/reconcile-a1.sql
-- Production additionally requires typing the production host interactively; --yes is
-- refused for production. Never paste this into a dashboard; never run it via autocommit.
-- This file is intentionally NOT in drizzle/migrations and is not recorded in
-- public.usop_applied_migrations: it is a production-specific data repair with exact fixture
-- UUIDs, not forward schema history. No schema, RLS, trigger or policy changes.
--
-- Context (USOP-001/002): A1 was manually cancelled with a status-only UPDATE. That made
-- the reservation non-blocking and let the lot occupancy trigger run, but it did not
-- replicate what expire_unpaid_reservations() does:
--   * payment_expires_at was left set (2026-12-16T14:13:53.445Z),
--   * final_price was left NULL, so reservation_balance() fell back to total_price and
--     returned -28800 paise,
--   * no payment_events row recorded the reconciliation.
--
-- This is an idempotent DATA repair. It is scoped to the exact A1 fixture reservation and
-- its slot and refuses to run if there is any payment, refund, promo redemption, pending
-- extension, unexpected status/expiry/price, or a different slot/total. Any refusal aborts
-- the enclosing transaction, so no rows or audit events are written. It never deletes
-- history, never changes status, never touches amount_charged, payments or refunds, and
-- never touches any other reservation.
--
-- Sourced from production via USOP-002 read-only inspection:
--   reservation fd445a29-4bdd-45cd-a48f-39061160ff8d
--   slot        788468f6-c49b-4bc3-b4cb-225e4d4b6424 (bay A1)
--   total_price 288; cancelled with no payments/refunds; expired hold above.
--
-- Audit trail: payment_events is append-only. This writes a NEW, truthfully timestamped
-- event (`manual_hold_reconciled`, actor `operator:usop-002a`), not a backdated
-- `hold_expired` event and not a fabricated historical cancellation. The original manual
-- cancellation remains unlogged by the business path; this event documents the
-- reconciliation and the state observed at that time. Re-running this file is a no-op:
-- it updates no fields and inserts no duplicate event once the correction and event exist.
--
-- Run as one transaction; any RAISE aborts before COMMIT and leaves nothing changed.

BEGIN;

SET LOCAL statement_timeout = '15s';

DO $$
DECLARE
  c_reservation uuid := 'fd445a29-4bdd-45cd-a48f-39061160ff8d';
  c_slot        uuid := '788468f6-c49b-4bc3-b4cb-225e4d4b6424';
  c_expected_expiry timestamptz := '2026-12-16T14:13:53.445Z';
  c_expected_total  numeric := 288;

  v_row record;
  v_payments int;
  v_refunds int;
  v_promo_redemptions int;
  v_updated int := 0;
  v_events int := 0;
  v_before_balance bigint;
  v_after_balance bigint;
BEGIN
  SELECT id, slot_id, driver_id, status::text AS status, total_price, final_price,
         payment_expires_at, pending_extension, amount_charged
    INTO v_row
    FROM public.reservations
   WHERE id = c_reservation
   FOR UPDATE;

  IF NOT FOUND THEN
    RAISE NOTICE 'USOP-002A: A1 reservation % is not present; no-op', c_reservation;
    RETURN;
  END IF;

  -- Never touch a different reservation, even if an ID were reused by mistake.
  IF v_row.slot_id IS DISTINCT FROM c_slot OR v_row.total_price IS DISTINCT FROM c_expected_total THEN
    RAISE EXCEPTION 'USOP-002A abort: reservation % is not the expected A1 fixture (slot/total mismatch)', c_reservation;
  END IF;

  -- Paid/refunded reservations are explicitly out of scope, including authorized/created
  -- payments and failed refunds: any money-related row aborts the repair.
  SELECT count(*) INTO v_payments FROM public.payments WHERE reservation_id = c_reservation;
  SELECT count(*) INTO v_refunds FROM public.refunds WHERE reservation_id = c_reservation;
  IF v_payments > 0 OR v_refunds > 0 THEN
    RAISE EXCEPTION 'USOP-002A abort: reservation % has % payment row(s) and % refund row(s); paid/refunded reservations must not be changed by this repair', c_reservation, v_payments, v_refunds;
  END IF;

  -- Promo releases belong to the normal expiry/cancellation path; do not silently drop them.
  SELECT count(*) INTO v_promo_redemptions FROM public.promo_redemptions WHERE reservation_id = c_reservation;
  IF v_promo_redemptions > 0 THEN
    RAISE EXCEPTION 'USOP-002A abort: reservation % has % promo redemption row(s); handle through the normal promo path', c_reservation, v_promo_redemptions;
  END IF;

  IF v_row.pending_extension IS NOT NULL THEN
    RAISE EXCEPTION 'USOP-002A abort: reservation % has a pending extension; out of scope', c_reservation;
  END IF;

  IF v_row.status IS DISTINCT FROM 'cancelled' THEN
    RAISE EXCEPTION 'USOP-002A abort: reservation % has status %, expected cancelled; refusing to change an upcoming/active/disputed/completed booking', c_reservation, v_row.status;
  END IF;

  IF v_row.final_price IS NOT NULL AND v_row.final_price IS DISTINCT FROM 0 THEN
    RAISE EXCEPTION 'USOP-002A abort: reservation % has final_price %, expected NULL or 0', c_reservation, v_row.final_price;
  END IF;

  IF v_row.payment_expires_at IS NOT NULL AND v_row.payment_expires_at IS DISTINCT FROM c_expected_expiry THEN
    RAISE EXCEPTION 'USOP-002A abort: reservation % has unexpected payment_expires_at %; refusing to guess', c_reservation, v_row.payment_expires_at;
  END IF;

  v_before_balance := public.reservation_balance(c_reservation);

  -- Do not zero a non-null price above; only NULL/0 are acceptable. Clear the hold and
  -- record the zero final price. Status stays 'cancelled' (so the occupancy trigger does
  -- not fire and the lot's already-consistent occupied_slots is preserved).
  IF v_row.final_price IS DISTINCT FROM 0 OR v_row.payment_expires_at IS NOT NULL THEN
    UPDATE public.reservations
       SET final_price = 0,
           payment_expires_at = NULL
     WHERE id = c_reservation
       AND slot_id = c_slot
       AND status = 'cancelled'
       AND (final_price IS NULL OR final_price = 0)
       AND (payment_expires_at IS NULL OR payment_expires_at = c_expected_expiry);

    GET DIAGNOSTICS v_updated = ROW_COUNT;
    IF v_updated <> 1 THEN
      RAISE EXCEPTION 'USOP-002A abort: expected to update exactly 1 A1 reservation, updated %; nothing committed', v_updated;
    END IF;
  END IF;

  v_after_balance := public.reservation_balance(c_reservation);
  IF v_after_balance IS DISTINCT FROM 0 THEN
    RAISE EXCEPTION 'USOP-002A abort: reservation % balance is % after correction, expected 0; nothing committed', c_reservation, v_after_balance;
  END IF;

  -- Truthful append-only audit event. Distinct kind, real execution time (now()), real
  -- actor. It records what was observed and what this repair changed; it does not pretend
  -- the system auto-expired the hold on 2026-12-16 or that a historical cancellation event
  -- existed. Idempotent: only one such event per reservation.
  INSERT INTO public.payment_events
    (reservation_id, user_id, kind, actor, reason, amount_paise, data)
  SELECT
    c_reservation,
    v_row.driver_id,
    'manual_hold_reconciled',
    'operator:usop-002a',
    'USOP-002A: A1 was manually cancelled before hold expiry; cleared the expired hold and set final_price to 0. No payment or refund existed.',
    NULL,
    jsonb_build_object(
      'source', 'USOP-002A',
      'fixture_bay', 'A1',
      'observed_before', jsonb_build_object(
        'status', v_row.status,
        'final_price', v_row.final_price,
        'payment_expires_at', v_row.payment_expires_at,
        'amount_charged', v_row.amount_charged,
        'balance_paise', v_before_balance
      ),
      'corrected', jsonb_build_object(
        'final_price', 0,
        'payment_expires_at', NULL,
        'balance_paise', v_after_balance
      ),
      'note', 'Reconciliation event created at repair time; not a reconstructed hold_expired or original-cancellation event.'
    )
  WHERE NOT EXISTS (
    SELECT 1
      FROM public.payment_events pe
     WHERE pe.reservation_id = c_reservation
       AND pe.kind = 'manual_hold_reconciled'
  );

  GET DIAGNOSTICS v_events = ROW_COUNT;

  RAISE NOTICE 'USOP-002A: A1 reconciled (updated=%, event_inserted=%, balance % -> %)', v_updated, v_events, v_before_balance, v_after_balance;
END $$;

COMMIT;
