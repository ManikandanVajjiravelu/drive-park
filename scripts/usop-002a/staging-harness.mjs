// USOP-002A/002B isolated staging harness (reproducible remediation regression test).
//
// Target: in-memory PGlite (PostgreSQL-compatible WASM) — NOT production and NOT a remote
// Supabase project. No network/database credentials are used and no production rows or
// customer data are copied. Synthetic driver/owner accounts and only the public fixture
// slot UUIDs / A1 reservation UUID are used so the canonical one-off and rollback
// predicates can be tested verbatim.
//
// This is a LOCAL isolated harness. It does not replace applying the one-off/rehearsal on
// remote USOP-TEST; see docs/usop-002a-remediation.md for the remote-staging blocker.
//
// Run from the repo root (PGlite is an ephemeral, gitignored local install; no package.json
// or lockfile change):
//   npm install --prefix scripts/usop-002a --no-save --no-package-lock @electric-sql/pglite
//   node scripts/usop-002a/staging-harness.mjs
// Results are written to test-results/usop-002a/staging-results.json.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "../..");
const RECONCILE_PATH = path.join(HERE, "reconcile-a1.sql");
const ROLLBACK_PATH = path.join(HERE, "rollback-test-bays.sql");
const RECONCILE_SQL = fs.readFileSync(RECONCILE_PATH, "utf8");
const ROLLBACK_SQL = fs.readFileSync(ROLLBACK_PATH, "utf8");
const RESULTS_DIR = path.join(ROOT, "test-results/usop-002a");

const OWNER = "eee8d1e8-8379-4ba8-885e-7c786e03e676";
const LOT = "1c4a44ee-274e-4719-a786-955929542e17";
const MYPALCE_OWNER = "44444444-4444-4444-8444-444444444444";
const DRIVER_A = "11111111-1111-4111-8111-111111111111";
const DRIVER_B = "22222222-2222-4222-8222-222222222222";
const PAID_DRIVER = "33333333-3333-4333-8333-333333333333";
const A1_SLOT = "788468f6-c49b-4bc3-b4cb-225e4d4b6424";
const A1_RES = "fd445a29-4bdd-45cd-a48f-39061160ff8d";
const A2_SLOT = "e5586b75-7b6c-4b39-8026-79a7f462fef5";
const A6_SLOT = "9521a93c-9cf3-442b-ba77-aeeb4749867e";
const A2_RES = "f7e321ce-8d38-4d3e-8f7b-036bd8310e50";
const A11_SLOT = "caa900c5-75ec-44e5-8da5-bf0ca1c1fe93";
const A11_RES = "5c0bdf3e-a1e7-43a6-8922-d6a9b25d8f29";
const PAID_SLOT = "d2b8d98c-ac38-4233-885d-08ca67f5f867"; // A4
const PAID_RES = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const PAID_PAYMENT = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const MYPALCE_SLOT = "b07915bf-d808-4bec-ac14-1790886ea0b0";
const EXTRA_SLOT = "9f9f9f9f-9f9f-4f9f-8f9f-9f9f9f9f9f9f";

const BAYS = [
  ["A1", "788468f6-c49b-4bc3-b4cb-225e4d4b6424", 1, 1],
  ["A2", "e5586b75-7b6c-4b39-8026-79a7f462fef5", 1, 2],
  ["A3", "f1f029fc-b2a8-409b-92ee-214ab3b1aee9", 1, 3],
  ["A4", "d2b8d98c-ac38-4233-885d-08ca67f5f867", 1, 4],
  ["A5", "b07836fa-c4a0-4191-b2b3-ea17dd005c98", 2, 1],
  ["A6", "9521a93c-9cf3-442b-ba77-aeeb4749867e", 2, 2],
  ["A7", "9915fb9e-036e-41e6-aeb8-c3b189506cff", 2, 3],
  ["A8", "cbca6e77-be2b-422f-ac62-1814cc61e3c5", 2, 4],
  ["A9", "2e6c8a1c-b11e-4611-9746-b3589641db1b", 3, 1],
  ["A10", "0264a9ad-ad32-4ce1-9c95-97b98a769630", 3, 2],
  ["A11", "caa900c5-75ec-44e5-8da5-bf0ca1c1fe93", 3, 3],
  ["A12", "0b9a408e-0619-49ab-9d00-3a99453a0a5a", 3, 4],
];

const SCHEMA_SQL = `
CREATE SCHEMA IF NOT EXISTS auth;
CREATE OR REPLACE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT NULL::uuid $$;
CREATE OR REPLACE FUNCTION public.has_role(_user uuid, _role text) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT false $$;
CREATE OR REPLACE FUNCTION public.is_privileged() RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT current_user NOT IN ('authenticated','anon') OR public.has_role(auth.uid(), 'admin')
$$;

CREATE TABLE public.parking_lots (
  id uuid PRIMARY KEY,
  owner_id uuid NOT NULL,
  name text NOT NULL,
  tier text NOT NULL DEFAULT 'T1',
  total_slots integer NOT NULL DEFAULT 0,
  occupied_slots integer NOT NULL DEFAULT 0,
  layout jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.slots (
  id uuid PRIMARY KEY,
  owner_id uuid NOT NULL,
  name text NOT NULL,
  approx_area text,
  full_address text,
  lat double precision,
  lng double precision,
  hourly_rate numeric NOT NULL DEFAULT 0,
  daily_rate numeric NOT NULL DEFAULT 0,
  monthly_rate numeric NOT NULL DEFAULT 0,
  status text NOT NULL DEFAULT 'open',
  vehicle_type text,
  vehicle_size_limit text,
  access_instructions text,
  photos text[],
  rating numeric NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  covered boolean NOT NULL DEFAULT false,
  cctv boolean NOT NULL DEFAULT false,
  disabled_access boolean NOT NULL DEFAULT false,
  height_limit_cm integer,
  width_limit_cm integer,
  cancellation_policy text,
  archived boolean NOT NULL DEFAULT false,
  lot_id uuid,
  slot_type text,
  base_rate numeric,
  is_available boolean NOT NULL DEFAULT true,
  approval_status text NOT NULL DEFAULT 'pending',
  approval_note text,
  approved_at timestamptz,
  bay_row smallint,
  bay_col smallint,
  bay_label text,
  held_until timestamptz,
  held_by uuid
);

CREATE TABLE public.reservations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  driver_id uuid NOT NULL,
  slot_id uuid NOT NULL,
  start_time timestamptz NOT NULL,
  end_time timestamptz NOT NULL,
  status text NOT NULL DEFAULT 'upcoming',
  total_price numeric NOT NULL DEFAULT 0,
  rate_type text NOT NULL DEFAULT 'hourly',
  created_at timestamptz NOT NULL DEFAULT now(),
  vehicle_id uuid,
  vehicle_plate text,
  price_breakdown jsonb,
  base_rate numeric,
  final_price_per_hour numeric,
  subtotal_amount numeric,
  gst_amount numeric,
  grand_total numeric,
  promo_code text,
  discount_amount numeric NOT NULL DEFAULT 0,
  payment_expires_at timestamptz,
  amount_charged numeric,
  pending_extension jsonb,
  final_price numeric,
  extended_minutes integer NOT NULL DEFAULT 0,
  arrived_at timestamptz,
  late_notified_at timestamptz,
  parking_notes text,
  reminder_sent_at timestamptz
);

CREATE TABLE public.payments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  reservation_id uuid NOT NULL,
  user_id uuid NOT NULL,
  amount_paise bigint NOT NULL,
  currency text NOT NULL DEFAULT 'INR',
  status text NOT NULL DEFAULT 'created',
  purpose text NOT NULL DEFAULT 'booking',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  refunded_amount_paise bigint NOT NULL DEFAULT 0,
  razorpay_order_id text,
  razorpay_payment_id text,
  razorpay_signature text
);

CREATE TABLE public.refunds (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  payment_id uuid NOT NULL,
  reservation_id uuid NOT NULL,
  user_id uuid NOT NULL,
  amount_paise bigint NOT NULL,
  reason text NOT NULL,
  idempotency_key text NOT NULL UNIQUE,
  status text NOT NULL DEFAULT 'queued',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  actor text NOT NULL DEFAULT 'system'
);

CREATE TABLE public.promo_codes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL,
  used_count integer NOT NULL DEFAULT 0
);
CREATE TABLE public.promo_redemptions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  promo_id uuid NOT NULL,
  user_id uuid NOT NULL,
  reservation_id uuid,
  discount_amount numeric NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.payment_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  reservation_id uuid,
  payment_id uuid,
  refund_id uuid,
  user_id uuid,
  kind text NOT NULL,
  actor text NOT NULL DEFAULT 'system',
  reason text,
  amount_paise bigint,
  data jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE OR REPLACE FUNCTION public.payment_events_append_only() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'payment_events is append-only'; END $$;
CREATE TRIGGER payment_events_no_change BEFORE UPDATE OR DELETE ON public.payment_events FOR EACH ROW EXECUTE FUNCTION public.payment_events_append_only();

CREATE TABLE public.notifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  type text NOT NULL,
  title text NOT NULL,
  body text,
  link text,
  read boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE public.slot_notify (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  driver_id uuid NOT NULL,
  slot_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE OR REPLACE FUNCTION public.reservation_has_captured_payment(_id uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (SELECT 1 FROM public.payments WHERE reservation_id = _id AND status IN ('captured','partially_refunded','refunded'))
$$;

CREATE OR REPLACE FUNCTION public.reservation_balance(_id uuid) RETURNS bigint LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT COALESCE((SELECT sum(amount_paise) FROM public.payments WHERE reservation_id = _id AND status IN ('captured','refunded','partially_refunded')),0)
       - COALESCE((SELECT sum(amount_paise) FROM public.refunds WHERE reservation_id = _id AND status <> 'failed'),0)
       - COALESCE((SELECT floor(COALESCE(final_price, total_price)*100)::bigint FROM public.reservations WHERE id = _id),0)
$$;

CREATE OR REPLACE FUNCTION public.slot_open_booking_count(_slot_id uuid) RETURNS integer LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT count(*)::int FROM public.reservations WHERE slot_id = _slot_id AND status IN ('upcoming','active','disputed')
$$;

CREATE OR REPLACE FUNCTION public.guard_slot_write() RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF public.is_privileged() THEN RETURN NEW; END IF;
  IF TG_OP = 'INSERT' THEN
    NEW.approval_status := 'pending'; NEW.approved_at := NULL; NEW.approval_note := NULL; NEW.rating := 0;
  ELSIF NEW.approval_status IS DISTINCT FROM OLD.approval_status
     OR NEW.approved_at IS DISTINCT FROM OLD.approved_at
     OR NEW.approval_note IS DISTINCT FROM OLD.approval_note
     OR NEW.rating IS DISTINCT FROM OLD.rating
     OR NEW.owner_id IS DISTINCT FROM OLD.owner_id THEN
    RAISE EXCEPTION 'Approval, rating and ownership are managed by Usop';
  END IF;
  IF TG_OP = 'UPDATE' AND NEW.archived AND NOT COALESCE(OLD.archived, false)
     AND public.slot_open_booking_count(NEW.id) > 0 THEN
    RAISE EXCEPTION 'This space has upcoming or active bookings. Contact support to cancel them first.';
  END IF;
  IF EXISTS (SELECT 1 FROM unnest(NEW.photos) p WHERE p !~ '^https://') THEN
    RAISE EXCEPTION 'Photos must be https links';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER guard_slot_write_trg BEFORE INSERT OR UPDATE ON public.slots FOR EACH ROW EXECUTE FUNCTION public.guard_slot_write();

CREATE OR REPLACE FUNCTION public.notify_on_slot_reopen() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NEW.status = 'open' AND OLD.status = 'full' THEN
    INSERT INTO public.notifications(user_id, type, title, body, link)
    SELECT sn.driver_id, 'slot_reopened', 'Slot available', NEW.name || ' just opened up.', '/slot/' || NEW.id::text
    FROM public.slot_notify sn WHERE sn.slot_id = NEW.id;
    DELETE FROM public.slot_notify WHERE slot_id = NEW.id;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER trg_notify_on_slot_reopen AFTER UPDATE OF status ON public.slots FOR EACH ROW EXECUTE FUNCTION public.notify_on_slot_reopen();

CREATE OR REPLACE FUNCTION public.sync_lot_occupancy() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_lot uuid;
BEGIN
  SELECT lot_id INTO v_lot FROM public.slots WHERE id = COALESCE(NEW.slot_id, OLD.slot_id);
  IF v_lot IS NULL THEN RETURN COALESCE(NEW, OLD); END IF;
  UPDATE public.parking_lots pl
  SET occupied_slots = LEAST(pl.total_slots, (
        SELECT COUNT(DISTINCT r.slot_id)
        FROM public.reservations r JOIN public.slots s ON s.id = r.slot_id
        WHERE s.lot_id = v_lot AND r.status IN ('upcoming','active')
      )),
      updated_at = now()
  WHERE pl.id = v_lot;
  RETURN COALESCE(NEW, OLD);
END $$;

CREATE OR REPLACE FUNCTION public.guard_reservation_insert() RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF NOT public.is_privileged() THEN RAISE EXCEPTION 'Bookings must be created through the booking service'; END IF;
  RETURN NEW;
END $$;
CREATE OR REPLACE FUNCTION public.guard_reservation_update() RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF NEW.status = 'completed' AND OLD.status IS DISTINCT FROM 'completed'
     AND NEW.total_price > 0 AND NOT public.is_privileged()
     AND NOT public.reservation_has_captured_payment(NEW.id) THEN
    RAISE EXCEPTION 'Please pay for this booking first';
  END IF;
  IF public.is_privileged() THEN RETURN NEW; END IF;
  IF (to_jsonb(NEW) - 'status') IS DISTINCT FROM (to_jsonb(OLD) - 'status') THEN
    RAISE EXCEPTION 'Only the booking status can be changed';
  END IF;
  IF NEW.status IS DISTINCT FROM OLD.status THEN
    IF NOT (NEW.status = 'cancelled' AND OLD.status = 'upcoming' AND OLD.start_time > now() AND auth.uid() = OLD.driver_id) THEN
      RAISE EXCEPTION 'Drivers can only cancel upcoming bookings before they start';
    END IF;
    IF public.reservation_has_captured_payment(OLD.id) THEN
      RAISE EXCEPTION 'Paid bookings must be cancelled through the app so refunds apply';
    END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER guard_reservation_insert_trg BEFORE INSERT ON public.reservations FOR EACH ROW EXECUTE FUNCTION public.guard_reservation_insert();
CREATE TRIGGER guard_reservation_update_trg BEFORE UPDATE ON public.reservations FOR EACH ROW EXECUTE FUNCTION public.guard_reservation_update();
CREATE TRIGGER reservations_sync_occupancy AFTER INSERT OR DELETE OR UPDATE OF status ON public.reservations FOR EACH ROW EXECUTE FUNCTION public.sync_lot_occupancy();

CREATE OR REPLACE FUNCTION public.release_promo(_reservation_id uuid) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE pid uuid;
BEGIN
  FOR pid IN DELETE FROM public.promo_redemptions WHERE reservation_id = _reservation_id RETURNING promo_id LOOP
    UPDATE public.promo_codes SET used_count = GREATEST(0, used_count - 1) WHERE id = pid;
  END LOOP;
END $$;

CREATE OR REPLACE FUNCTION public.log_payment_event(_kind text, _reservation_id uuid, _payment_id uuid, _refund_id uuid, _amount bigint, _actor text, _reason text, _data jsonb DEFAULT NULL) RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  INSERT INTO public.payment_events(kind, reservation_id, payment_id, refund_id, user_id, amount_paise, actor, reason, data)
  VALUES (_kind, _reservation_id, _payment_id, _refund_id, (SELECT driver_id FROM public.reservations WHERE id = _reservation_id), _amount, COALESCE(_actor,'system'), _reason, _data)
$$;

CREATE OR REPLACE FUNCTION public.expire_unpaid_reservations() RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE n integer := 0; rid uuid;
BEGIN
  FOR rid IN
    UPDATE public.reservations r SET status = 'cancelled', payment_expires_at = NULL, final_price = 0
     WHERE r.payment_expires_at IS NOT NULL AND r.payment_expires_at < now()
       AND r.status IN ('upcoming','active')
       AND NOT EXISTS (SELECT 1 FROM public.payments p WHERE p.reservation_id = r.id AND p.status IN ('captured','partially_refunded','refunded'))
    RETURNING r.id
  LOOP
    PERFORM public.release_promo(rid);
    PERFORM public.log_payment_event('hold_expired', rid, NULL, NULL, NULL, 'system', 'unpaid hold expired', NULL);
    n := n + 1;
  END LOOP;
  UPDATE public.reservations SET pending_extension = NULL
   WHERE pending_extension IS NOT NULL AND (pending_extension->>'expires_at')::timestamptz < now();
  RETURN n;
END $$;
`;

async function newDb() {
  const db = new PGlite();
  await db.exec(SCHEMA_SQL);
  return db;
}

const q = async (db, sql, params = []) => (await db.query(sql, params)).rows;

async function seed(db, { withA1 = true, a1Paid = false, extraSlot = false } = {}) {
  await db.exec(`
    INSERT INTO public.parking_lots (id, owner_id, name, tier, total_slots, occupied_slots, layout, created_at, updated_at)
    VALUES ('${LOT}', '${OWNER}', 'Test Lot', 'T1', 12, 0, '{"rows":3,"cols":4,"entrance_side":"top"}'::jsonb, '2026-12-08T15:52:32.594Z', '2026-12-16T13:58:53.515Z');
  `);

  const slotRows = BAYS.map(([label, id, row, col]) => {
    const heldUntil =
      label === "A6" ? "'2026-12-16T18:07:58.941Z'::timestamptz" : "NULL::timestamptz";
    const heldBy = label === "A6" ? `'${DRIVER_A}'::uuid` : "NULL::uuid";
    return `('${id}', '${OWNER}', 'Test Bay', 'Chennai', '${label}', ${row}, ${col}, true, false, 'open', 'approved', 50, 400, 1500, 50, 4.6, '${LOT}', ${heldUntil}, ${heldBy}, '2026-12-08T15:52:32.594Z', '2026-12-08T15:52:32.594Z')`;
  }).join(",\n");

  await db.exec(`
    INSERT INTO public.slots
      (id, owner_id, name, approx_area, bay_label, bay_row, bay_col,
       archived, is_available, status, approval_status, hourly_rate, daily_rate, monthly_rate, base_rate, rating, lot_id,
       held_until, held_by, created_at, approved_at)
    VALUES ${slotRows};
    INSERT INTO public.slots
      (id, owner_id, name, approx_area, status, approval_status, archived, is_available, hourly_rate, daily_rate, monthly_rate, base_rate, slot_type, vehicle_type, rating, created_at)
    VALUES ('${MYPALCE_SLOT}', '${MYPALCE_OWNER}', 'mypalce', 'West Tambaram', 'open', 'pending', false, true, 40, 300, 6000, 30, 'standard_car', 'both', 0, '2026-12-03T07:58:43.436Z');
  `);

  if (extraSlot) {
    await db.exec(`
      INSERT INTO public.slots
        (id, owner_id, name, approx_area, bay_label, bay_row, bay_col,
         archived, is_available, status, approval_status, hourly_rate, daily_rate, monthly_rate, base_rate, rating, lot_id, created_at, approved_at)
      VALUES ('${EXTRA_SLOT}', '${OWNER}', 'Test Bay', 'Chennai', 'EXTRA', 9, 9, true, false, 'open', 'approved', 50, 400, 1500, 50, 4.6, '${LOT}', '2026-12-08T15:52:32.594Z', '2026-12-08T15:52:32.594Z');
    `);
  }

  // A2/A11: production-style cancelled reservations; A1: upcoming with an expired hold;
  // paid: a completed unrelated booking with a captured payment (balance 0).
  const a1Row = withA1
    ? `, ('${A1_RES}', '${DRIVER_A}', '${A1_SLOT}', '2026-12-16T14:12:00Z', '2026-12-16T16:12:00Z', 'upcoming', 288, 288, 288, NULL, '2026-12-16T14:13:53.445Z', 'hourly', '2026-12-16T13:58:53.515Z', NULL::timestamptz)`
    : "";
  await db.exec(`
    INSERT INTO public.reservations
      (id, driver_id, slot_id, start_time, end_time, status, total_price, grand_total, amount_charged, final_price, payment_expires_at, rate_type, created_at, arrived_at)
    VALUES
      ('${A2_RES}', '${DRIVER_B}', '${A2_SLOT}', '2026-12-10T15:49:00Z', '2026-12-10T17:49:00Z', 'cancelled', 230, 230, 230, 0, NULL, 'hourly', '2026-12-10T15:34:41.596Z', NULL),
      ('${A11_RES}', '${DRIVER_A}', '${A11_SLOT}', '2026-12-08T16:20:00Z', '2026-12-08T18:20:00Z', 'cancelled', 230, 230, 230, 0, NULL, 'hourly', '2026-12-08T16:05:44.352Z', '2026-12-08T16:06:22.468Z'),
      ('${PAID_RES}', '${PAID_DRIVER}', '${PAID_SLOT}', '2026-12-11T10:00:00Z', '2026-12-11T12:00:00Z', 'completed', 100, 100, 100, 100, NULL, 'hourly', '2026-12-11T09:40:00Z', NULL)${a1Row};
    INSERT INTO public.payments (id, reservation_id, user_id, amount_paise, status, purpose, created_at)
    VALUES ('${PAID_PAYMENT}', '${PAID_RES}', '${PAID_DRIVER}', 10000, 'captured', 'booking', '2026-12-11T09:41:00Z');
  `);

  if (a1Paid) {
    await db.exec(`
      INSERT INTO public.payments (id, reservation_id, user_id, amount_paise, status, purpose, created_at)
      VALUES ('dddddddd-dddd-4ddd-8ddd-dddddddddddd', '${A1_RES}', '${DRIVER_A}', 28800, 'captured', 'booking', '2026-12-16T14:00:00Z');
    `);
  }

  // Production has 5 events: A11 cancelled, A2 hold_expired, 3 orphaned November events.
  // A1 has no event before the repair (the manual cancellation was unlogged).
  await db.exec(`
    INSERT INTO public.payment_events (id, reservation_id, user_id, kind, actor, reason, amount_paise, created_at)
    VALUES
      ('e1111111-1111-4111-8111-111111111111', '${A11_RES}', '${DRIVER_A}', 'cancelled', '${DRIVER_A}', NULL, 0, '2026-12-08T16:06:35.204Z'),
      ('e2222222-2222-4222-8222-222222222222', '${A2_RES}', '${DRIVER_B}', 'hold_expired', 'system', 'unpaid hold expired', NULL, '2026-12-16T13:58:52.167Z'),
      ('e3333333-3333-4333-8333-333333333333', 'e2943aa8-d86f-4de3-bea0-5017c63a9cd7', NULL, 'dispute_resolved', 'admin:deleted', 'remediate', NULL, '2026-11-04T20:35:02Z'),
      ('e4444444-4444-4444-8444-444444444444', 'e2943aa8-d86f-4de3-bea0-5017c63a9cd7', NULL, 'refund_requested', 'admin:deleted', 'refund', 10000, '2026-11-04T20:42:10Z'),
      ('e5555555-5555-4555-8555-555555555555', 'e2943aa8-d86f-4de3-bea0-5017c63a9cd7', NULL, 'dispute_refunded', 'admin:deleted', 'refund', 10000, '2026-11-04T20:42:10Z');
    INSERT INTO public.notifications (id, user_id, type, title, body, link, read, created_at)
    VALUES
      ('f1111111-1111-4111-8111-111111111111', '${DRIVER_A}', 'booking_confirmed', 'Booking confirmed', 'A1', '/reservations', true, '2026-12-16T13:58:53.515Z'),
      ('f2222222-2222-4222-8222-222222222222', '${OWNER}', 'new_booking', 'New booking', 'A1', '/bookings', false, '2026-12-16T13:58:53.515Z');
  `);
}

const slotSnapshot = async (db) =>
  q(
    db,
    `
  SELECT id, name, owner_id, lot_id, bay_label, archived, is_available, status, approval_status, rating,
         hourly_rate, daily_rate, monthly_rate, base_rate, held_until, held_by, created_at, approved_at
  FROM public.slots ORDER BY id
`,
  );
const reservationSnapshot = async (db) =>
  q(
    db,
    `
  SELECT id, driver_id, slot_id, status, total_price, grand_total, amount_charged, final_price,
         payment_expires_at, pending_extension, created_at, arrived_at, start_time, end_time
  FROM public.reservations ORDER BY id
`,
  );
const eventSnapshot = async (db) =>
  q(
    db,
    `
  SELECT id, reservation_id, user_id, kind, actor, reason, amount_paise, data, created_at
  FROM public.payment_events ORDER BY created_at, id
`,
  );
const otherSnapshot = async (db) => ({
  payments: await q(
    db,
    "SELECT id, reservation_id, user_id, amount_paise, status, purpose, created_at FROM public.payments ORDER BY id",
  ),
  refunds: await q(
    db,
    "SELECT id, payment_id, reservation_id, amount_paise, status, actor FROM public.refunds ORDER BY id",
  ),
  lots: await q(
    db,
    "SELECT id, name, total_slots, occupied_slots, layout, updated_at FROM public.parking_lots ORDER BY id",
  ),
  notifications: await q(
    db,
    "SELECT id, user_id, type, title, link, read FROM public.notifications ORDER BY id",
  ),
  slotNotify: await q(db, "SELECT id, driver_id, slot_id FROM public.slot_notify ORDER BY id"),
  promo: await q(db, "SELECT id, code, used_count FROM public.promo_codes ORDER BY id"),
  promoRedemptions: await q(
    db,
    "SELECT id, promo_id, reservation_id FROM public.promo_redemptions ORDER BY id",
  ),
});

const j = (v) => JSON.stringify(v);
const assert = (cond, message) => {
  if (!cond) throw new Error(message);
};
const eq = (a, b, message) =>
  assert(
    j(a) === j(b),
    `${message}\n  actual:   ${j(a).slice(0, 1200)}\n  expected: ${j(b).slice(0, 1200)}`,
  );

async function applyReconcile(db) {
  // The one-off file carries its own BEGIN/COMMIT; apply-sql --file runs it as one query.
  await db.exec(RECONCILE_SQL);
}

async function attemptRollback(db, sql = ROLLBACK_SQL) {
  try {
    await db.exec(sql);
    return { ok: true };
  } catch (e) {
    let rollbackError = null;
    try {
      await db.exec("ROLLBACK;");
    } catch (re) {
      rollbackError = String(re.message || re).slice(0, 160);
    }
    return { ok: false, error: String(e.message || e), rollbackError };
  }
}

const results = [];
async function test(name, fn) {
  const started = Date.now();
  try {
    const evidence = await fn();
    results.push({ name, pass: true, durationMs: Date.now() - started, evidence });
    console.log(`PASS ${name}`);
  } catch (e) {
    results.push({
      name,
      pass: false,
      durationMs: Date.now() - started,
      error: String(e.message || e),
    });
    console.log(`FAIL ${name}: ${String(e.message || e)}`);
  }
}

// ---------------------------------------------------------------------------
// 1. Root-cause reproduction: manual status-only cancellation vs expire function
// ---------------------------------------------------------------------------
await test("A1 reproduction: manual status-only cancel leaves expiry/null final/no event/negative balance (occupancy becomes 0)", async () => {
  const db = await newDb();
  await seed(db, { withA1: true });
  const pre = (
    await q(
      db,
      "SELECT r.id, r.status, r.payment_expires_at, r.final_price, public.reservation_balance(r.id) AS balance FROM public.reservations r WHERE r.id=$1",
      [A1_RES],
    )
  )[0];
  eq(pre.status, "upcoming", "A1 starts upcoming");
  assert(pre.final_price === null, `A1 initial final_price should be NULL, got ${pre.final_price}`);
  eq(String(pre.balance), "-28800", "A1 initial balance is -28800 (unpaid, total 288)");
  eq(
    (await q(db, "SELECT occupied_slots FROM public.parking_lots WHERE id=$1", [LOT]))[0]
      .occupied_slots,
    1,
    "lot occupied starts at 1 (A1 upcoming)",
  );
  eq(
    (await q(db, "SELECT public.slot_open_booking_count($1)::int AS n", [A1_SLOT]))[0].n,
    1,
    "A1 open booking count starts at 1",
  );

  // Exactly the status-only statement inferred in USOP-002 from pg_stat_statements.
  const manual = await q(
    db,
    "UPDATE public.reservations SET status='cancelled' WHERE status='upcoming' RETURNING id",
  );
  eq(
    manual.map((r) => r.id),
    [A1_RES],
    "manual status-only UPDATE affects only A1",
  );

  const after = (
    await q(
      db,
      "SELECT status, payment_expires_at::text AS expiry, final_price, public.reservation_balance($1)::text AS balance FROM public.reservations WHERE id=$1",
      [A1_RES],
    )
  )[0];
  eq(after.status, "cancelled", "A1 is cancelled");
  eq(
    new Date(after.expiry).toISOString(),
    "2026-12-16T14:13:53.445Z",
    "expired payment_expires_at is still set after manual cancel",
  );
  assert(
    after.final_price === null,
    `final_price remains NULL after manual cancel, got ${after.final_price}`,
  );
  eq(after.balance, "-28800", "balance remains -28800 after manual cancel");
  eq(
    (
      await q(db, "SELECT count(*)::int AS n FROM public.payment_events WHERE reservation_id=$1", [
        A1_RES,
      ])
    )[0].n,
    0,
    "no payment event was written",
  );
  eq(
    (
      await q(
        db,
        "SELECT occupied_slots, updated_at::text AS updated FROM public.parking_lots WHERE id=$1",
        [LOT],
      )
    )[0].occupied_slots,
    0,
    "occupancy trigger sets occupied_slots to 0",
  );
  eq(
    (await q(db, "SELECT public.slot_open_booking_count($1)::int AS n", [A1_SLOT]))[0].n,
    0,
    "open booking count is now 0",
  );
  await db.close();
  return { pre, manualRows: manual.length, after, events: 0, lotOccupied: 0, openCount: 0 };
});

await test("Reference: existing expire_unpaid_reservations() clears hold, zeroes final_price, logs hold_expired, balance=0, occupancy=0", async () => {
  const db = await newDb();
  await seed(db, { withA1: true });
  const n = (await q(db, "SELECT public.expire_unpaid_reservations()::int AS n"))[0].n;
  eq(n, 1, "expire function expires exactly 1 reservation");
  const a1 = (
    await q(
      db,
      "SELECT status, payment_expires_at, final_price, public.reservation_balance($1)::text AS balance FROM public.reservations WHERE id=$1",
      [A1_RES],
    )
  )[0];
  eq(a1.status, "cancelled", "A1 cancelled");
  assert(
    a1.payment_expires_at === null,
    `payment_expires_at cleared, got ${a1.payment_expires_at}`,
  );
  assert(Number(a1.final_price) === 0, `final_price 0, got ${a1.final_price}`);
  eq(a1.balance, "0", "balance 0");
  const ev = await q(
    db,
    "SELECT kind, actor, reason FROM public.payment_events WHERE reservation_id=$1",
    [A1_RES],
  );
  eq(
    ev,
    [{ kind: "hold_expired", actor: "system", reason: "unpaid hold expired" }],
    "hold_expired event written by existing function",
  );
  eq(
    (await q(db, "SELECT occupied_slots FROM public.parking_lots WHERE id=$1", [LOT]))[0]
      .occupied_slots,
    0,
    "lot occupancy 0",
  );
  await db.close();
  return { expired: n, a1, events: ev };
});

// ---------------------------------------------------------------------------
// 2. Proposed controlled one-off A1 reconciliation
// ---------------------------------------------------------------------------
await test("Repair: one-off repair fixes manual A1 state idempotently, logs truthful manual_hold_reconciled, preserves history/occupancy/payments/unrelated", async () => {
  const db = await newDb();
  await seed(db, { withA1: true });
  await q(db, "UPDATE public.reservations SET status='cancelled' WHERE status='upcoming'");
  const before = {
    a1: (await q(db, "SELECT * FROM public.reservations WHERE id=$1", [A1_RES]))[0],
    events: await eventSnapshot(db),
    slots: await slotSnapshot(db),
    reservations: await reservationSnapshot(db),
    others: await otherSnapshot(db),
  };
  eq(
    String(
      await q(db, "SELECT public.reservation_balance($1)::text AS b", [A1_RES]).then((r) => r[0].b),
    ),
    "-28800",
    "pre-repair balance -28800",
  );

  await applyReconcile(db);
  const a1 = (
    await q(
      db,
      "SELECT id, driver_id, slot_id, status, total_price, amount_charged, final_price, payment_expires_at, created_at, arrived_at, start_time, end_time, public.reservation_balance(id)::text AS balance FROM public.reservations WHERE id=$1",
      [A1_RES],
    )
  )[0];
  eq(a1.status, "cancelled", "status remains cancelled");
  eq(a1.driver_id, DRIVER_A, "driver unchanged");
  eq(a1.slot_id, A1_SLOT, "slot unchanged");
  eq(Number(a1.total_price), 288, "total_price unchanged");
  eq(Number(a1.amount_charged), 288, "amount_charged unchanged");
  assert(
    a1.final_price !== null && Number(a1.final_price) === 0,
    `final_price 0, got ${a1.final_price}`,
  );
  assert(
    a1.payment_expires_at === null,
    `payment_expires_at cleared, got ${a1.payment_expires_at}`,
  );
  eq(a1.balance, "0", "reservation_balance is 0");
  eq(a1.created_at, before.a1.created_at, "created_at/history preserved");
  eq(a1.start_time, before.a1.start_time, "start_time preserved");
  eq(a1.end_time, before.a1.end_time, "end_time preserved");

  const a1Events = await q(
    db,
    "SELECT kind, actor, reason, amount_paise, data FROM public.payment_events WHERE reservation_id=$1",
    [A1_RES],
  );
  eq(a1Events.length, 1, "exactly one audit event for A1");
  eq(
    a1Events[0].kind,
    "manual_hold_reconciled",
    "distinct truthful event kind (not fabricated hold_expired)",
  );
  eq(a1Events[0].actor, "operator:usop-002a", "truthful actor");
  assert(a1Events[0].reason.includes("manually cancelled"), "reason documents manual cancellation");
  assert(a1Events[0].data.corrected.balance_paise === 0, "event records corrected balance 0");
  eq(a1Events[0].data.observed_before.final_price, null, "event records observed NULL final_price");
  eq(
    a1Events[0].data.observed_before.balance_paise,
    -28800,
    "event records observed -28800 balance",
  );

  const afterEvents = await eventSnapshot(db);
  eq(
    afterEvents.length,
    before.events.length + 1,
    "exactly one new payment event globally (5 -> 6)",
  );
  const unchangedEvents = afterEvents.filter((e) => e.reservation_id !== A1_RES);
  eq(unchangedEvents, before.events, "all pre-existing/orphan events unchanged");
  eq(await slotSnapshot(db), before.slots, "all slots unchanged (no fixture reactivated)");
  const afterRes = await reservationSnapshot(db);
  eq(
    afterRes.filter((r) => r.id !== A1_RES),
    before.reservations.filter((r) => r.id !== A1_RES),
    "A2/A11/paid reservations unchanged",
  );
  eq(
    await otherSnapshot(db),
    before.others,
    "payments/refunds/lot(outside updated_at)/notifications/promo unchanged",
  );
  eq(
    (await q(db, "SELECT occupied_slots FROM public.parking_lots WHERE id=$1", [LOT]))[0]
      .occupied_slots,
    0,
    "lot occupancy remains 0",
  );
  eq(
    (await q(db, "SELECT public.slot_open_booking_count($1)::int AS n", [A1_SLOT]))[0].n,
    0,
    "A1 open count 0",
  );
  eq(
    (
      await q(db, "SELECT archived, is_available, status FROM public.slots WHERE id=$1", [A1_SLOT])
    )[0],
    { archived: true, is_available: false, status: "open" },
    "A1 fixture remains archived/unavailable",
  );

  // Second execution: idempotent no-op.
  const afterFirst = {
    a1: (await q(db, "SELECT * FROM public.reservations WHERE id=$1", [A1_RES]))[0],
    events: await eventSnapshot(db),
    slots: await slotSnapshot(db),
    reservations: await reservationSnapshot(db),
    others: await otherSnapshot(db),
  };
  await applyReconcile(db);
  eq(
    await q(db, "SELECT * FROM public.reservations WHERE id=$1", [A1_RES]),
    [afterFirst.a1],
    "second run leaves A1 row byte-identical",
  );
  eq(await eventSnapshot(db), afterFirst.events, "second run inserts no duplicate event");
  eq(await slotSnapshot(db), afterFirst.slots, "second run leaves slots unchanged");
  eq(
    await reservationSnapshot(db),
    afterFirst.reservations,
    "second run leaves reservations unchanged",
  );
  eq(await otherSnapshot(db), afterFirst.others, "second run leaves other tables unchanged");
  eq(
    (
      await q(
        db,
        "SELECT count(*)::int AS n FROM public.payment_events WHERE reservation_id=$1 AND kind='manual_hold_reconciled'",
        [A1_RES],
      )
    )[0].n,
    1,
    "one manual_hold_reconciled event after repeat",
  );

  eq(
    (
      await q(
        db,
        "SELECT count(*)::int AS n FROM public.slots WHERE archived=true AND is_available=false AND name='Test Bay'",
      )
    )[0].n,
    12,
    "all 12 fixtures remain archived/unavailable after repair",
  );
  const eventsAfterSecond = (await eventSnapshot(db)).length;
  const paymentsAfter = (await otherSnapshot(db)).payments.length;
  const a1Slot = (
    await q(db, "SELECT archived, is_available, status FROM public.slots WHERE id=$1", [A1_SLOT])
  )[0];
  await db.close();
  return {
    a1: {
      status: a1.status,
      final_price: Number(a1.final_price),
      payment_expires_at: a1.payment_expires_at,
      balance: a1.balance,
    },
    auditEvent: {
      kind: a1Events[0].kind,
      actor: a1Events[0].actor,
      reason: a1Events[0].reason,
      observed_before: a1Events[0].data.observed_before,
      corrected: a1Events[0].data.corrected,
    },
    eventsBefore: before.events.length,
    eventsAfterFirst: afterEvents.length,
    eventsAfterSecond,
    slotsStillArchived: 12,
    a1SlotState: a1Slot,
    unrelatedReservationsUnchanged: 3,
    paymentsBefore: before.others.payments.length,
    paymentsAfter,
  };
});

await test("Safety: A1 with any payment row aborts one-off repair and changes nothing (paid reservation protection)", async () => {
  const db = await newDb();
  await seed(db, { withA1: true, a1Paid: true });
  await q(db, "UPDATE public.reservations SET status='cancelled' WHERE status='upcoming'");
  const before = {
    a1: (await q(db, "SELECT * FROM public.reservations WHERE id=$1", [A1_RES]))[0],
    reservations: await reservationSnapshot(db),
    events: await eventSnapshot(db),
    slots: await slotSnapshot(db),
    others: await otherSnapshot(db),
  };
  let error = null;
  try {
    await applyReconcile(db);
  } catch (e) {
    error = String(e.message || e);
    try {
      await db.exec("ROLLBACK;");
    } catch {}
  }
  assert(error && /payment row/.test(error), `expected paid-A1 abort, got: ${error}`);
  eq(
    await q(db, "SELECT * FROM public.reservations WHERE id=$1", [A1_RES]),
    [before.a1],
    "paid A1 reservation unchanged",
  );
  eq(await reservationSnapshot(db), before.reservations, "all reservations unchanged");
  eq(await eventSnapshot(db), before.events, "no audit event inserted");
  eq(await slotSnapshot(db), before.slots, "all slots unchanged");
  eq(await otherSnapshot(db), before.others, "payments/refunds/lot/notifications unchanged");
  eq(
    Number((await q(db, "SELECT public.reservation_balance($1)::text AS b", [A1_RES]))[0].b),
    0,
    "paid A1 balance unchanged at 0",
  );
  await db.close();
  return {
    aborted: true,
    error: error.slice(0, 180),
    a1Unchanged: true,
    paymentsUnchanged: before.others.payments.length,
  };
});

await test("Safety: unexpected A1 state (non-null final_price) aborts one-off repair and changes nothing", async () => {
  const db = await newDb();
  await seed(db, { withA1: true });
  await db.exec(
    `UPDATE public.reservations SET status='cancelled', final_price=500, payment_expires_at=NULL WHERE id='${A1_RES}';`,
  );
  const before = {
    reservations: await reservationSnapshot(db),
    events: await eventSnapshot(db),
    slots: await slotSnapshot(db),
    others: await otherSnapshot(db),
  };
  let error = null;
  try {
    await applyReconcile(db);
  } catch (e) {
    error = String(e.message || e);
    try {
      await db.exec("ROLLBACK;");
    } catch {}
  }
  assert(
    error && /final_price/.test(error),
    `expected unexpected-final_price abort, got: ${error}`,
  );
  eq(await reservationSnapshot(db), before.reservations, "A1/reservations unchanged");
  eq(await eventSnapshot(db), before.events, "no event");
  eq(await slotSnapshot(db), before.slots, "slots unchanged");
  eq(await otherSnapshot(db), before.others, "other tables unchanged");
  await db.close();
  return { aborted: true, error: error.slice(0, 160), unchanged: true };
});

await test("Safety: one-off repair is a no-op when A1 is absent (fresh/test environments)", async () => {
  const db = await newDb();
  await seed(db, { withA1: false });
  const before = {
    reservations: await reservationSnapshot(db),
    events: await eventSnapshot(db),
    slots: await slotSnapshot(db),
    others: await otherSnapshot(db),
  };
  await applyReconcile(db);
  eq(await reservationSnapshot(db), before.reservations, "reservations unchanged");
  eq(await eventSnapshot(db), before.events, "events unchanged");
  eq(await slotSnapshot(db), before.slots, "slots unchanged");
  eq(await otherSnapshot(db), before.others, "other tables unchanged");
  assert(
    (
      await q(
        db,
        "SELECT count(*)::int AS n FROM public.payment_events WHERE kind='manual_hold_reconciled'",
      )
    )[0].n === 0,
    "no event inserted",
  );
  await db.close();
  return { noA1: true, changedRows: 0, eventInserted: 0 };
});

// ---------------------------------------------------------------------------
// 3. Guarded rollback tests (staging only; never production)
// ---------------------------------------------------------------------------
await test("Rollback success: restores exactly 12 canonical fixtures, including A5; leaves extra/mypalce/A1/paid untouched and creates no notifications", async () => {
  const db = await newDb();
  await seed(db, { withA1: true, extraSlot: true });
  await q(db, "UPDATE public.reservations SET status='cancelled' WHERE status='upcoming'");
  await applyReconcile(db);
  const before = {
    slots: await slotSnapshot(db),
    reservations: await reservationSnapshot(db),
    events: await eventSnapshot(db),
    others: await otherSnapshot(db),
  };
  // Extra row is not a canonical ID and must never be touched by rollback.
  eq(
    (await q(db, "SELECT archived, is_available FROM public.slots WHERE id=$1", [EXTRA_SLOT]))[0],
    { archived: true, is_available: false },
    "extra Test Bay-like row starts archived",
  );
  const res = await attemptRollback(db);
  assert(res.ok, `rollback should succeed, got ${res.error || ""}`);
  const restored = await q(
    db,
    `
    SELECT id, bay_label, archived, is_available, status, approval_status, owner_id, lot_id
    FROM public.slots WHERE id = ANY($1::uuid[]) ORDER BY bay_row, bay_col
  `,
    [BAYS.map(([, id]) => id)],
  );
  assert(restored.length === 12, `expected 12 restored rows, got ${restored.length}`);
  for (const r of restored) {
    eq(
      {
        archived: r.archived,
        is_available: r.is_available,
        status: r.status,
        approval_status: r.approval_status,
        owner_id: r.owner_id,
        lot_id: r.lot_id,
      },
      {
        archived: false,
        is_available: true,
        status: "open",
        approval_status: "approved",
        owner_id: OWNER,
        lot_id: LOT,
      },
      `row ${r.bay_label} restored to exact pre-archive visibility`,
    );
  }
  eq(
    restored.find((r) => r.bay_label === "A5").id,
    "b07836fa-c4a0-4191-b2b3-ea17dd005c98",
    "A5 canonical UUID restored",
  );
  eq(
    (
      await q(db, "SELECT archived, is_available, status FROM public.slots WHERE id=$1", [
        EXTRA_SLOT,
      ])
    )[0],
    { archived: true, is_available: false, status: "open" },
    "extra row untouched",
  );
  eq(
    (
      await q(db, "SELECT archived, is_available, approval_status FROM public.slots WHERE id=$1", [
        MYPALCE_SLOT,
      ])
    )[0],
    { archived: false, is_available: true, approval_status: "pending" },
    "mypalce untouched",
  );
  eq(
    (
      await q(
        db,
        "SELECT count(*)::int AS n FROM public.slots WHERE archived=false AND is_available=true AND approval_status='approved'",
      )
    )[0].n,
    12,
    "staging public-eligible = 12 after rollback",
  );
  eq(
    (
      await q(
        db,
        "SELECT archived, is_available, status, held_until::text AS held_until, held_by FROM public.slots WHERE id=$1",
        [A6_SLOT],
      )
    )[0],
    {
      archived: false,
      is_available: true,
      status: "open",
      held_until: "2026-12-16 18:07:58.941+00",
      held_by: DRIVER_A,
    },
    "A6 restored; pre-existing stale expired hold remains intentionally",
  );
  eq(
    await reservationSnapshot(db),
    before.reservations,
    "reservations (incl. cancelled A1 and paid row) unchanged by rollback",
  );
  eq(await eventSnapshot(db), before.events, "payment_events unchanged by rollback");
  const afterOthers = await otherSnapshot(db);
  eq(afterOthers.payments, before.others.payments, "payments unchanged by rollback");
  eq(afterOthers.refunds, before.others.refunds, "refunds unchanged by rollback");
  eq(
    afterOthers.notifications,
    before.others.notifications,
    "notifications unchanged (no slot_notify; status stays open)",
  );
  eq(afterOthers.slotNotify, before.others.slotNotify, "slot_notify unchanged");
  eq(afterOthers.promo, before.others.promo, "promo unchanged");
  eq(afterOthers.promoRedemptions, before.others.promoRedemptions, "promo redemptions unchanged");
  eq(afterOthers.lots, before.others.lots, "lot row/occupied_slots unchanged by rollback");
  // Slots differ only in archived/is_available (and nothing else).
  const afterSlots = await slotSnapshot(db);
  const changedIds = afterSlots.filter((s, i) => j(s) !== j(before.slots[i])).map((s) => s.id);
  eq(new Set(changedIds).size, 12, "exactly 12 canonical slots changed");
  assert(
    changedIds.every((id) => BAYS.some(([, bid]) => bid === id)),
    "only canonical fixture IDs changed",
  );
  await db.close();
  return {
    restored: 12,
    a5: "b07836fa-c4a0-4191-b2b3-ea17dd005c98",
    publicEligible: 12,
    extraSlotUntouched: true,
    mypalceUntouched: true,
    notificationsUnchanged: true,
    reservationsUnchanged: true,
    paymentsRefundsUnchanged: true,
  };
});

await test("Rollback failure: malformed A5 UUID (old typo) aborts with 11 locked, leaves all 12 archived", async () => {
  const db = await newDb();
  await seed(db, { withA1: true });
  await q(db, "UPDATE public.reservations SET status='cancelled' WHERE status='upcoming'");
  await applyReconcile(db);
  // Reconstruct the exact old malformed A5 UUID and confirm it exists nowhere.
  const oldTypo = "b07836fa-c4a0-4191-b2b3-ea17dd505c98";
  eq(
    (await q(db, "SELECT count(*)::int AS n FROM public.slots WHERE id=$1", [oldTypo]))[0].n,
    0,
    "malformed A5 matches no slot",
  );
  const before = {
    slots: await slotSnapshot(db),
    reservations: await reservationSnapshot(db),
    events: await eventSnapshot(db),
    others: await otherSnapshot(db),
  };
  const badSql = ROLLBACK_SQL.replaceAll("b07836fa-c4a0-4191-b2b3-ea17dd005c98", oldTypo);
  const res = await attemptRollback(db, badSql);
  assert(!res.ok, "malformed-A5 rollback must abort");
  assert(
    /expected 12 eligible archived fixture rows, locked 11/.test(res.error),
    `expected 12/11 count message, got: ${res.error.slice(0, 220)}`,
  );
  eq(await slotSnapshot(db), before.slots, "no slots changed after aborted rollback");
  eq(
    (
      await q(
        db,
        "SELECT count(*)::int AS n FROM public.slots WHERE id = ANY($1::uuid[]) AND archived=true AND is_available=false",
        [BAYS.map(([, id]) => id)],
      )
    )[0].n,
    12,
    "all 12 remain archived/unavailable",
  );
  eq(await reservationSnapshot(db), before.reservations, "reservations unchanged");
  eq(await eventSnapshot(db), before.events, "events unchanged");
  eq(await otherSnapshot(db), before.others, "other tables unchanged");
  await db.close();
  return {
    aborted: true,
    error: res.error.slice(0, 180),
    locked: 11,
    rowsChanged: 0,
    malformedA5Present: false,
  };
});

await test("Rollback failure: one fixture in wrong state (A5 already available) aborts with no partial changes", async () => {
  const db = await newDb();
  await seed(db, { withA1: true });
  await q(db, "UPDATE public.reservations SET status='cancelled' WHERE status='upcoming'");
  await applyReconcile(db);
  // Simulate drift: A5 canonical row is not in the exact archived/unavailable state.
  await db.exec(
    `UPDATE public.slots SET is_available=true WHERE id='b07836fa-c4a0-4191-b2b3-ea17dd005c98';`,
  );
  const before = {
    slots: await slotSnapshot(db),
    reservations: await reservationSnapshot(db),
    events: await eventSnapshot(db),
    others: await otherSnapshot(db),
  };
  const res = await attemptRollback(db);
  assert(!res.ok, "rollback must abort when only 11 rows are eligible");
  assert(
    /expected 12 eligible archived fixture rows, locked 11/.test(res.error),
    `expected 12/11 count message, got: ${res.error.slice(0, 220)}`,
  );
  eq(await slotSnapshot(db), before.slots, "no partial updates (A1..A4/A6..A12 remain archived)");
  eq(await reservationSnapshot(db), before.reservations, "reservations unchanged");
  eq(await eventSnapshot(db), before.events, "events unchanged");
  eq(await otherSnapshot(db), before.others, "other tables unchanged");
  await db.close();
  return { aborted: true, error: res.error.slice(0, 180), rowsChanged: 0 };
});

await test("Rollback failure: mid-update trigger error aborts the whole transaction (no partial restore)", async () => {
  const db = await newDb();
  await seed(db, { withA1: true });
  await q(db, "UPDATE public.reservations SET status='cancelled' WHERE status='upcoming'");
  await applyReconcile(db);
  await db.exec(`
    CREATE OR REPLACE FUNCTION public.staging_fail_rollback() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      IF NEW.id = '9521a93c-9cf3-442b-ba77-aeeb4749867e' THEN RAISE EXCEPTION 'staging injected mid-update failure'; END IF;
      RETURN NEW;
    END $$;
    CREATE TRIGGER staging_fail_rollback_trg BEFORE UPDATE ON public.slots FOR EACH ROW EXECUTE FUNCTION public.staging_fail_rollback();
  `);
  const before = {
    slots: await slotSnapshot(db),
    reservations: await reservationSnapshot(db),
    events: await eventSnapshot(db),
    others: await otherSnapshot(db),
  };
  const res = await attemptRollback(db);
  assert(!res.ok, "rollback must abort on mid-update trigger error");
  assert(
    /staging injected mid-update failure/.test(res.error),
    `expected injected error, got: ${res.error.slice(0, 220)}`,
  );
  eq(
    await slotSnapshot(db),
    before.slots,
    "transaction rolled back: ALL 12 still archived, including rows updated before A6",
  );
  eq(
    (
      await q(
        db,
        "SELECT count(*)::int AS n FROM public.slots WHERE id = ANY($1::uuid[]) AND archived=true AND is_available=false",
        [BAYS.map(([, id]) => id)],
      )
    )[0].n,
    12,
    "all 12 remain archived/unavailable",
  );
  eq(await reservationSnapshot(db), before.reservations, "reservations unchanged");
  eq(await eventSnapshot(db), before.events, "events unchanged");
  eq(await otherSnapshot(db), before.others, "other tables unchanged");
  await db.close();
  return {
    aborted: true,
    error: res.error.slice(0, 180),
    rowsChanged: 0,
    note: "staging-only trigger dropped with the in-memory DB",
  };
});

await test("Rollback repeat: a second execution aborts (0 eligible rows) and does not double-toggle or create notifications", async () => {
  const db = await newDb();
  await seed(db, { withA1: true });
  await q(db, "UPDATE public.reservations SET status='cancelled' WHERE status='upcoming'");
  await applyReconcile(db);
  const first = await attemptRollback(db);
  assert(first.ok, `first rollback should succeed: ${first.error || ""}`);
  const afterFirst = {
    slots: await slotSnapshot(db),
    reservations: await reservationSnapshot(db),
    events: await eventSnapshot(db),
    others: await otherSnapshot(db),
  };
  const second = await attemptRollback(db);
  assert(!second.ok, "second rollback must abort because expected 12 eligible rows but 0 remain");
  assert(
    /expected 12 eligible archived fixture rows, locked 0/.test(second.error),
    `expected 12/0 count message, got: ${second.error.slice(0, 220)}`,
  );
  eq(await slotSnapshot(db), afterFirst.slots, "slots stay restored");
  eq(await reservationSnapshot(db), afterFirst.reservations, "reservations unchanged");
  eq(await eventSnapshot(db), afterFirst.events, "events unchanged");
  eq(await otherSnapshot(db), afterFirst.others, "other tables unchanged");
  eq(
    (await q(db, "SELECT count(*)::int AS n FROM public.notifications"))[0].n,
    2,
    "no reopen notifications created",
  );
  await db.close();
  return {
    firstOk: true,
    secondAborted: true,
    error: second.error.slice(0, 160),
    rowsChangedBySecond: 0,
    notifications: 2,
  };
});

await test("Audit event: append-only trigger rejects UPDATE/DELETE, so the reconciliation record is immutable", async () => {
  const db = await newDb();
  await seed(db, { withA1: true });
  await q(db, "UPDATE public.reservations SET status='cancelled' WHERE status='upcoming'");
  await applyReconcile(db);
  const before = await q(
    db,
    "SELECT id, reservation_id, user_id, kind, actor, reason, amount_paise, data, created_at FROM public.payment_events WHERE reservation_id=$1",
    [A1_RES],
  );
  eq(before.length, 1, "one reconciliation event exists");
  let updateError = null;
  try {
    await db.exec(
      `UPDATE public.payment_events SET reason='tampered' WHERE reservation_id='${A1_RES}';`,
    );
  } catch (e) {
    updateError = String(e.message || e);
    try {
      await db.exec("ROLLBACK;");
    } catch {}
  }
  assert(
    updateError && /append-only/.test(updateError),
    `expected append-only UPDATE rejection, got: ${updateError}`,
  );
  let deleteError = null;
  try {
    await db.exec(`DELETE FROM public.payment_events WHERE reservation_id='${A1_RES}';`);
  } catch (e) {
    deleteError = String(e.message || e);
    try {
      await db.exec("ROLLBACK;");
    } catch {}
  }
  assert(
    deleteError && /append-only/.test(deleteError),
    `expected append-only DELETE rejection, got: ${deleteError}`,
  );
  eq(
    await q(
      db,
      "SELECT id, reservation_id, user_id, kind, actor, reason, amount_paise, data, created_at FROM public.payment_events WHERE reservation_id=$1",
      [A1_RES],
    ),
    before,
    "event remains byte-identical after rejected mutation attempts",
  );
  await db.close();
  return {
    updateRejected: true,
    deleteRejected: true,
    error: updateError.slice(0, 120),
    eventUnchanged: true,
  };
});

// ---------------------------------------------------------------------------
// Summary
// ---------------------------------------------------------------------------
const passed = results.filter((r) => r.pass).length;
const failed = results.length - passed;
const summary = {
  target: "pglite://memory/usop-002a-staging (isolated, no network, no production access)",
  harness: "scripts/usop-002a/staging-harness.mjs",
  generatedAt: new Date().toISOString(),
  tests: results.length,
  passed,
  failed,
  results,
};
fs.mkdirSync(RESULTS_DIR, { recursive: true });
fs.writeFileSync(path.join(RESULTS_DIR, "staging-results.json"), JSON.stringify(summary, null, 2));
console.log(`\n${passed}/${results.length} staging tests passed; failed=${failed}`);
if (failed) process.exitCode = 1;
