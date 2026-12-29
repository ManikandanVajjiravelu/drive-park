-- USOP-002A: guarded rollback of the 12 USOP-001 Test Bay archives.
--
-- NOT a migration. Do not add this to drizzle/migrations and do not run it through
-- scripts/apply-sql.mjs: a rollback is a one-off operational action, not part of forward
-- schema history. Do not run it at all unless an approved rollback is declared by the
-- engineering lead.
--
-- Actual post-cleanup state this restores (verified read-only in USOP-002):
--   * archived = true
--   * is_available = false          <-- the archive changed this; the old USOP-001 rollback
--   * status = 'open'                   omitted it and would have left the rows hidden
--   * approval_status = 'approved'   (never changed; rollback does not touch it)
--   * owner_id / lot_id unchanged
--   * A5 canonical UUID = b07836fa-c4a0-4191-b2b3-ea17dd005c98
--     (the old rollback's ...ea17dd505c98 matched no row; fixed below)
--
-- Target: exactly the 12 canonical fixture rows, all in the actual archived state.
-- Safety:
--   * The rows are locked FOR UPDATE before anything changes.
--   * If the expected row count is not exactly 12 (wrong/missing UUID such as the old A5
--     typo, wrong owner/lot, already-restored row, changed status, or extra state), the DO
--     block RAISEs, which aborts the transaction. Nothing is committed.
--   * If the UPDATE affects anything other than 12 rows, the DO block RAISEs and aborts the
--     transaction; a partially applied update cannot commit.
--   * No approval_status, owner, lot, rating, pricing, photos, holds or other rows are
--     changed. No rows are deleted. A1 remains cancelled; occupancy/A1 remediation are not
--     undone. slot_notify is currently 0; status stays 'open', so notify_on_slot_reopen
--     (full -> open) is not triggered.
--
-- Run as one transaction with a client that stops/rolls back on error, e.g.:
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f scripts/usop-002a/rollback-test-bays.sql
-- or execute this whole file as one transaction in the approved SQL editor. Never execute
-- its statements piecemeal with autocommit. After success, wait past the 60s public-slot
-- cache TTL before checking /park; verify A1/mypalce/reservations separately.
--
-- After execution, verify (read-only):
--   SELECT id, bay_label, archived, is_available, status, approval_status, owner_id, lot_id
--   FROM public.slots
--   WHERE id = ANY(ARRAY[...all 12 canonical IDs...]::uuid[])
--   ORDER BY bay_row, bay_col;
--   -- expect 12 rows: archived=false, is_available=true, status='open', approved.

BEGIN;

SET LOCAL statement_timeout = '15s';

DO $$
DECLARE
  c_expected int := 12;
  c_ids uuid[] := ARRAY[
    '788468f6-c49b-4bc3-b4cb-225e4d4b6424', -- A1
    'e5586b75-7b6c-4b39-8026-79a7f462fef5', -- A2
    'f1f029fc-b2a8-409b-92ee-214ab3b1aee9', -- A3
    'd2b8d98c-ac38-4233-885d-08ca67f5f867', -- A4
    'b07836fa-c4a0-4191-b2b3-ea17dd005c98', -- A5 (canonical)
    '9521a93c-9cf3-442b-ba77-aeeb4749867e', -- A6
    '9915fb9e-036e-41e6-aeb8-c3b189506cff', -- A7
    'cbca6e77-be2b-422f-ac62-1814cc61e3c5', -- A8
    '2e6c8a1c-b11e-4611-9746-b3589641db1b', -- A9
    '0264a9ad-ad32-4ce1-9c95-97b98a769630', -- A10
    'caa900c5-75ec-44e5-8da5-bf0ca1c1fe93', -- A11
    '0b9a408e-0619-49ab-9d00-3a99453a0a5a'  -- A12
  ]::uuid[];
  c_owner uuid := 'eee8d1e8-8379-4ba8-885e-7c786e03e676';
  c_lot uuid := '1c4a44ee-274e-4719-a786-955929542e17';
  v_locked int;
  v_updated int;
BEGIN
  -- Lock only rows matching the exact fixture identity and actual post-cleanup state.
  -- A missing/malformed ID (e.g., the old A5 typo) or any drift reduces v_locked.
  PERFORM 1
    FROM public.slots
   WHERE id = ANY(c_ids)
     AND name = 'Test Bay'
     AND owner_id = c_owner
     AND lot_id = c_lot
     AND archived = true
     AND is_available = false
     AND status = 'open'
     FOR UPDATE;

  GET DIAGNOSTICS v_locked = ROW_COUNT;
  IF v_locked <> c_expected THEN
    RAISE EXCEPTION 'USOP-002A rollback aborted: expected % eligible archived fixture rows, locked %; no rows changed', c_expected, v_locked;
  END IF;

  UPDATE public.slots
     SET archived = false,
         is_available = true,
         status = 'open'
   WHERE id = ANY(c_ids)
     AND name = 'Test Bay'
     AND owner_id = c_owner
     AND lot_id = c_lot
     AND archived = true
     AND is_available = false
     AND status = 'open';

  GET DIAGNOSTICS v_updated = ROW_COUNT;
  IF v_updated <> c_expected THEN
    RAISE EXCEPTION 'USOP-002A rollback aborted: expected % rows updated, updated %; transaction rolled back', c_expected, v_updated;
  END IF;

  RAISE NOTICE 'USOP-002A rollback: restored % fixture rows (archived=false, is_available=true, status=open)', v_updated;
END $$;

COMMIT;
