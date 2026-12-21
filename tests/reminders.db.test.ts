/**
 * Migration 0028: claim_due_reminders() atomically claims settled upcoming bookings in
 * the [now + 20 min, now + 40 min] window, exactly once.
 *
 * DB-backed like tests/owner-documents.test.ts: self-skips unless RUN_DB_TESTS=1 and
 * PGHOST are set, so CI without a test project stays green. Requires 0028 to be applied
 * to usop-test first, and runs as the project's login role (no SET ROLE; no role leak).
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Client } from "pg";
import { randomUUID } from "node:crypto";

const enabled = process.env.RUN_DB_TESTS === "1" && !!process.env.PGHOST;
const client = new Client({
  ssl: process.env.PGSSL === "0" ? false : { rejectUnauthorized: false },
});

const driver = randomUUID();
const host = randomUUID();
const nowIso = "2026-12-21T10:00:00.000Z";
const nowMs = Date.parse(nowIso);
const slotName = "Reminder Test Bay";
const slotArea = "Anna Nagar West";
const secretAddress = "1 Secret Reminder Rd";

const reservationIds: string[] = [];
const slotIds: string[] = [];

const sql = (text: string, params: unknown[] = []) => client.query(text, params);

type ReservationStatus = "upcoming" | "active" | "completed" | "cancelled" | "disputed";

/**
 * Approve the host's ID + ownership proofs before creating any approved slot:
 * guard_slot_requires_verified_owner (0011) refuses a slot insert/update to
 * approval_status 'approved' unless the owner's latest id_proof and ownership_proof are
 * both 'approved'. Columns (0011): owner_documents(id default, owner_id, kind,
 * storage_path CHECK length 3-300, status CHECK pending|approved|rejected, note,
 * reviewed_by nullable, reviewed_at nullable, created_at default clock_timestamp()).
 * The test login role is privileged, so guard_owner_documents_write allows direct
 * approved inserts (same as seedDoc in tests/owner-documents.test.ts); storage_path must
 * start with the owner's folder. reviewed_by stays NULL (nullable; guard only sets it
 * when auth.uid() is present) and reviewed_at is now(). 0027's trigger then flips
 * profiles.verified, which this test never reads.
 */
async function seedApprovedOwnerDocuments(ownerId: string): Promise<void> {
  const documents = [
    ["id_proof", `${ownerId}/reminders-test-${randomUUID()}-id.pdf`],
    ["ownership_proof", `${ownerId}/reminders-test-${randomUUID()}-ownership.pdf`],
  ] as const;
  for (const [kind, storagePath] of documents) {
    await sql(
      `INSERT INTO public.owner_documents (owner_id, kind, storage_path, status, reviewed_at)
       VALUES ($1, $2, $3, 'approved', now())`,
      [ownerId, kind, storagePath],
    );
  }
}

async function makeSlot(name = slotName, area = slotArea): Promise<string> {
  const id = randomUUID();
  await sql(
    `INSERT INTO public.slots
       (id, owner_id, name, approx_area, full_address, lat, lng, hourly_rate, daily_rate, monthly_rate, status, approval_status)
     VALUES ($1,$2,$3,$4,$5,13,80,100,800,8000,'open','approved')`,
    [id, host, name, area, secretAddress],
  );
  slotIds.push(id);
  return id;
}

type InsertOpts = {
  slotId: string;
  /** Start offset from the fixed `now`, in seconds (exact boundary control). */
  startOffsetSeconds: number;
  status?: ReservationStatus;
  totalPrice?: number;
  /** Insert a captured payment for the full total (paid fixture). */
  paid?: boolean;
  reminderSentAt?: string | null;
  paymentExpiresAt?: string | null;
};

async function insertReservation(opts: InsertOpts): Promise<string> {
  const id = randomUUID();
  const start = new Date(nowMs + opts.startOffsetSeconds * 1000);
  const end = new Date(start.getTime() + 60 * 60_000);
  const total = opts.totalPrice ?? 0;
  const status = opts.status ?? "upcoming";
  await sql(
    `INSERT INTO public.reservations
       (id, driver_id, slot_id, start_time, end_time, status, rate_type, total_price, grand_total, amount_charged, payment_expires_at, reminder_sent_at)
     VALUES ($1,$2,$3,$4,$5,$6,'hourly',$7,$7,$7,$8,$9)`,
    [
      id,
      driver,
      opts.slotId,
      start.toISOString(),
      end.toISOString(),
      status,
      total,
      opts.paymentExpiresAt ?? null,
      opts.reminderSentAt ?? null,
    ],
  );
  reservationIds.push(id);

  if (opts.paid) {
    const paymentId = randomUUID();
    // guard_payment_insert only allows non-admins to insert status 'created'; a superuser
    // UPDATE then captures it (guard_payment_update blocks only authenticated/anon).
    await sql(
      `INSERT INTO public.payments (id, reservation_id, user_id, amount_paise, currency, status, purpose)
       VALUES ($1,$2,$3,$4,'INR','created','booking')`,
      [paymentId, id, driver, Math.round(total * 100)],
    );
    await sql(
      `UPDATE public.payments SET status = 'captured', razorpay_payment_id = $2 WHERE id = $1`,
      [paymentId, `pay_test_${paymentId.slice(0, 8)}`],
    );
  }
  return id;
}

async function claim(nowTs: string = nowIso): Promise<Array<Record<string, unknown>>> {
  const r = await sql(`SELECT * FROM public.claim_due_reminders($1::timestamptz)`, [nowTs]);
  return r.rows as Array<Record<string, unknown>>;
}

/** Claims count for exactly one row; guards against accidental cross-test claims. */
async function claimOne(nowTs: string = nowIso): Promise<Array<Record<string, unknown>>> {
  const rows = await claim(nowTs);
  expect(rows).toHaveLength(1);
  return rows;
}

async function reminderSentAt(id: string): Promise<Date | null> {
  const r = await sql(`SELECT reminder_sent_at FROM public.reservations WHERE id = $1`, [id]);
  return (r.rows[0]?.reminder_sent_at as Date | null) ?? null;
}

describe.skipIf(!enabled)("claim_due_reminders (migration 0028)", () => {
  beforeAll(
    async () => {
      await client.connect();
      for (const id of [driver, host]) {
        await sql(
          `INSERT INTO auth.users (id, email, raw_user_meta_data, aud, role)
           VALUES ($1, $2, '{"role":"driver"}', 'authenticated', 'authenticated')`,
          [id, `${id}@test.usop`],
        );
      }
      // 0011's listing gate needs the host's approvals in place before makeSlot inserts
      // an approved slot; 0027's trigger also sets profiles.verified (not asserted here).
      await seedApprovedOwnerDocuments(host);
    },
    30_000,
  );

  afterAll(async () => {
    if (!enabled) return;
    try {
      await sql("DELETE FROM public.notifications WHERE user_id = ANY($1)", [[driver, host]]).catch(
        () => {},
      );
      if (reservationIds.length) {
        await sql("DELETE FROM public.refunds WHERE reservation_id = ANY($1)", [reservationIds]).catch(
          () => {},
        );
        await sql(
          "DELETE FROM public.payment_events WHERE reservation_id = ANY($1)",
          [reservationIds],
        ).catch(() => {});
        await sql("DELETE FROM public.payments WHERE reservation_id = ANY($1)", [reservationIds]).catch(
          () => {},
        );
        await sql("DELETE FROM public.reservations WHERE id = ANY($1)", [reservationIds]).catch(
          () => {},
        );
      }
      if (slotIds.length) {
        await sql("DELETE FROM public.slots WHERE id = ANY($1)", [slotIds]).catch(() => {});
      }
      // owner_documents reference auth.users; remove the host's seeded proofs explicitly
      // before the users (profiles and the 0027 trigger's rows cascade with auth.users).
      await sql("DELETE FROM public.owner_documents WHERE owner_id = $1", [host]).catch(() => {});
      await sql("DELETE FROM auth.users WHERE id = ANY($1)", [[driver, host]]).catch(() => {});
    } finally {
      await client.end();
    }
  }, 30_000);

  it("claims a settled (captured-paid) upcoming row inside the window and stamps reminder_sent_at", async () => {
    const slotId = await makeSlot();
    const paidId = await insertReservation({
      slotId,
      startOffsetSeconds: 30 * 60,
      totalPrice: 100,
      paid: true,
    });

    const rows = await claimOne();

    const row = rows[0];
    expect(row.id).toBe(paidId);
    expect(row.driver_id).toBe(driver);
    expect(row.slot_id).toBe(slotId);
    expect(row.slot_name).toBe(slotName);
    expect(row.slot_area).toBe(slotArea);
    expect(row.start_time).toBeInstanceOf(Date);
    expect(row.end_time).toBeInstanceOf(Date);
    // Exactly the claim columns: no full address, access instructions or private fields.
    // Both sides sorted: `slot_id` sorts before `slot_name`.
    expect(Object.keys(row).sort()).toEqual([
      "driver_id",
      "end_time",
      "id",
      "slot_area",
      "slot_id",
      "slot_name",
      "start_time",
    ]);
    expect(JSON.stringify(row)).not.toContain(secretAddress);

    const stamp = await reminderSentAt(paidId);
    expect(stamp).toBeInstanceOf(Date);
  }, 30_000);

  it("claims a free (settled, total 0) booking and never claims it a second time", async () => {
    const slotId = await makeSlot();
    const freeId = await insertReservation({
      slotId,
      startOffsetSeconds: 30 * 60,
      totalPrice: 0,
    });

    const first = await claim();
    expect(first.map((r) => r.id)).toEqual([freeId]);
    const stamp = await reminderSentAt(freeId);
    expect(stamp).toBeInstanceOf(Date);

    // Second call (same or later window): reminder_sent_at is already set, nothing is
    // claimed and the timestamp is not rewritten.
    const second = await claim();
    expect(second).toEqual([]);
    expect(await reminderSentAt(freeId)).toEqual(stamp);
  }, 30_000);

  it("does not claim unpaid, legacy-unpaid, cancelled, non-upcoming or already-reminded rows", async () => {
    const futureHold = new Date(nowMs + 15 * 60_000).toISOString();
    const unpaidHoldId = await insertReservation({
      slotId: await makeSlot(),
      startOffsetSeconds: 30 * 60,
      totalPrice: 100,
      paymentExpiresAt: futureHold,
    });
    // Pre-hold legacy unpaid: payment_expires_at is NULL but no capture exists, so
    // reservation_balance is negative — the settled predicate excludes it.
    const legacyUnpaidId = await insertReservation({
      slotId: await makeSlot(),
      startOffsetSeconds: 30 * 60,
      totalPrice: 100,
      paymentExpiresAt: null,
    });
    const cancelledId = await insertReservation({
      slotId: await makeSlot(),
      startOffsetSeconds: 30 * 60,
      totalPrice: 0,
      status: "cancelled",
    });
    const activeId = await insertReservation({
      slotId: await makeSlot(),
      startOffsetSeconds: 30 * 60,
      totalPrice: 0,
      status: "active",
    });
    const completedId = await insertReservation({
      slotId: await makeSlot(),
      startOffsetSeconds: 30 * 60,
      totalPrice: 0,
      status: "completed",
    });
    const disputedId = await insertReservation({
      slotId: await makeSlot(),
      startOffsetSeconds: 30 * 60,
      totalPrice: 0,
      status: "disputed",
    });
    const remindedId = await insertReservation({
      slotId: await makeSlot(),
      startOffsetSeconds: 30 * 60,
      totalPrice: 0,
      reminderSentAt: nowIso,
    });

    expect(await claim()).toEqual([]);

    for (const id of [
      unpaidHoldId,
      legacyUnpaidId,
      cancelledId,
      activeId,
      completedId,
      disputedId,
    ]) {
      expect(await reminderSentAt(id)).toBeNull();
    }
    expect((await reminderSentAt(remindedId))?.toISOString()).toBe(nowIso);
  }, 30_000);

  it("uses an inclusive [now+20m, now+40m] window", async () => {
    const justBeforeId = await insertReservation({
      slotId: await makeSlot(),
      startOffsetSeconds: 20 * 60 - 1, // now + 19m59s
    });
    const atStartId = await insertReservation({
      slotId: await makeSlot(),
      startOffsetSeconds: 20 * 60, // now + 20m (inclusive)
    });
    const atEndId = await insertReservation({
      slotId: await makeSlot(),
      startOffsetSeconds: 40 * 60, // now + 40m (inclusive)
    });
    const justAfterId = await insertReservation({
      slotId: await makeSlot(),
      startOffsetSeconds: 40 * 60 + 1, // now + 40m01s
    });

    const rows = await claim();

    expect(rows.map((r) => r.id)).toEqual([atStartId, atEndId]);
    expect(await reminderSentAt(atStartId)).toBeInstanceOf(Date);
    expect(await reminderSentAt(atEndId)).toBeInstanceOf(Date);
    expect(await reminderSentAt(justBeforeId)).toBeNull();
    expect(await reminderSentAt(justAfterId)).toBeNull();
  }, 30_000);

  it("grants execute to service_role only and adds the reminder_sent_at column", async () => {
    const grants = await sql(
      `SELECT
         has_function_privilege('anon', 'public.claim_due_reminders(timestamptz)', 'EXECUTE') AS anon,
         has_function_privilege('authenticated', 'public.claim_due_reminders(timestamptz)', 'EXECUTE') AS authenticated,
         has_function_privilege('service_role', 'public.claim_due_reminders(timestamptz)', 'EXECUTE') AS service_role`,
    );
    expect(grants.rows[0]).toEqual({ anon: false, authenticated: false, service_role: true });

    const column = await sql(
      `SELECT count(*)::int AS present
         FROM information_schema.columns
        WHERE table_schema = 'public'
          AND table_name = 'reservations'
          AND column_name = 'reminder_sent_at'`,
    );
    expect(column.rows[0].present).toBe(1);
  }, 30_000);
});
