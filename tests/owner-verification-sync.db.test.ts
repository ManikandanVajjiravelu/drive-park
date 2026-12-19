/**
 * Migration 0027: profiles.verified / verification_status mirror owner_documents.
 *
 * DB-backed like tests/owner-documents.test.ts: self-skips unless RUN_DB_TESTS=1 and
 * PGHOST are set, so CI without a test project stays green. Requires migration 0027 to
 * be applied to the test project first.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Client } from "pg";
import { randomUUID } from "node:crypto";

const enabled = process.env.RUN_DB_TESTS === "1" && !!process.env.PGHOST;
const client = new Client({
  ssl: process.env.PGSSL === "0" ? false : { rejectUnauthorized: false },
});

const syncOwner = randomUUID();
const noteOwner = randomUUID();
const backfillOwner = randomUUID();
const backfillEmptyOwner = randomUUID();
const stateOwner = randomUUID();
const admin = randomUUID();
const owners = [syncOwner, noteOwner, backfillOwner, backfillEmptyOwner, stateOwner];

const sql = (text: string, params: unknown[] = []) => client.query(text, params);

/**
 * Run as a signed-in user and COMMIT. Unlike owner-documents' asUser, the effects here
 * must persist so the trigger can be observed from a fresh query.
 *
 * Role hygiene: BEGIN / SET LOCAL ROLE / COMMIT keeps the impersonation inside one
 * transaction, and the explicit RESET ROLE in `finally` guarantees the shared connection
 * is back to its login role even if a statement failed mid-transaction. A stale
 * `authenticated` role would break the afterAll cleanup (`DELETE FROM auth.users` is the
 * login role's job, exactly as in owner-documents.test.ts).
 */
async function asUserCommit<T>(uid: string, fn: () => Promise<T>): Promise<T> {
  await sql("BEGIN");
  try {
    await sql("SELECT set_config('request.jwt.claims', $1, true)", [
      JSON.stringify({ sub: uid, role: "authenticated" }),
    ]);
    await sql("SET LOCAL ROLE authenticated");
    const result = await fn();
    await sql("COMMIT");
    return result;
  } catch (e) {
    await sql("ROLLBACK").catch(() => {});
    throw e;
  } finally {
    await sql("RESET ROLE").catch(() => {});
  }
}

async function ownerUpload(
  ownerId: string,
  kind: "id_proof" | "ownership_proof",
): Promise<string> {
  const r = await asUserCommit(ownerId, () =>
    sql(
      `INSERT INTO public.owner_documents (owner_id, kind, storage_path)
       VALUES ($1, $2, $3) RETURNING id`,
      [ownerId, kind, `${ownerId}/${randomUUID()}.pdf`],
    ),
  );
  return r.rows[0].id as string;
}

async function adminSetStatus(
  docId: string,
  status: "approved" | "rejected",
  note: string | null = null,
): Promise<void> {
  await asUserCommit(admin, () =>
    sql(`UPDATE public.owner_documents SET status = $2, note = $3 WHERE id = $1`, [
      docId,
      status,
      note,
    ]),
  );
}

async function profileState(ownerId: string) {
  const r = await sql(
    `SELECT verified, verification_status, verification_note FROM public.profiles WHERE user_id = $1`,
    [ownerId],
  );
  return r.rows[0] as {
    verified: boolean;
    verification_status: string;
    verification_note: string | null;
  };
}

async function verificationState(ownerId: string) {
  const r = await sql(
    `SELECT verified, verification_status FROM public.owner_verification_state($1)`,
    [ownerId],
  );
  return r.rows[0] as { verified: boolean; verification_status: string };
}

describe.skipIf(!enabled)("profile verification sync (migration 0027)", () => {
  beforeAll(async () => {
    await client.connect();
    for (const id of [...owners, admin]) {
      await sql(
        `INSERT INTO auth.users (id, email, raw_user_meta_data, aud, role)
         VALUES ($1, $2, '{"role":"landowner"}', 'authenticated', 'authenticated')`,
        [id, `${id}@test.usop`],
      );
    }
    await sql(`INSERT INTO public.user_roles (user_id, role) VALUES ($1, 'admin')`, [admin]);
  });

  afterAll(async () => {
    if (!enabled) return;
    try {
      // Defensive: end any stray transaction and drop any impersonated role before
      // deleting as the login role (same cleanup shape as tests/owner-documents.test.ts,
      // which deletes auth.users last). ROLLBACK outside a transaction is a harmless
      // warning, not an error.
      await sql("ROLLBACK").catch(() => {});
      await sql("RESET ROLE").catch(() => {});
      await sql("DELETE FROM public.owner_documents WHERE owner_id = ANY($1)", [owners]);
      await sql("DELETE FROM public.profiles WHERE user_id = ANY($1)", [owners]);
      await sql("DELETE FROM public.user_roles WHERE user_id = $1", [admin]);
      await sql("DELETE FROM auth.users WHERE id = ANY($1)", [[...owners, admin]]);
    } finally {
      await client.end();
    }
  });

  // Each scenario makes a dozen or more round trips through the pooler (a few hundred
  // milliseconds each), so the default 5 s Vitest timeout is too tight; 30 s per test.
  it(
    "syncs verified and verification_status from the latest documents on upload and review",
    async () => {
      expect(await profileState(syncOwner)).toEqual({
        verified: false,
        verification_status: "unverified",
        verification_note: null,
      });

      const idDoc = await ownerUpload(syncOwner, "id_proof");
      expect(await profileState(syncOwner)).toEqual({
        verified: false,
        verification_status: "pending",
        verification_note: null,
      });

      await adminSetStatus(idDoc, "approved");
      // One approved kind only: not verified and nothing pending.
      expect(await profileState(syncOwner)).toEqual({
        verified: false,
        verification_status: "unverified",
        verification_note: null,
      });

      const ownDoc = await ownerUpload(syncOwner, "ownership_proof");
      expect((await profileState(syncOwner)).verification_status).toBe("pending");

      await adminSetStatus(ownDoc, "approved");
      expect(await profileState(syncOwner)).toEqual({
        verified: true,
        verification_status: "approved",
        verification_note: null,
      });

      // A newer pending id_proof replaces the old approved one as "latest".
      const replacement = await ownerUpload(syncOwner, "id_proof");
      expect(await profileState(syncOwner)).toEqual({
        verified: false,
        verification_status: "pending",
        verification_note: null,
      });

      await adminSetStatus(replacement, "rejected", "The ID photo is blurred");
      expect(await profileState(syncOwner)).toEqual({
        verified: false,
        verification_status: "rejected",
        verification_note: null,
      });

      // Re-upload after rejection and approve: verified again.
      const finalDoc = await ownerUpload(syncOwner, "id_proof");
      await adminSetStatus(finalDoc, "approved");
      expect(await profileState(syncOwner)).toEqual({
        verified: true,
        verification_status: "approved",
        verification_note: null,
      });
    },
    30_000,
  );

  it("does not touch profiles on a note-only update, and clears a stale note on the next sync", async () => {
    const doc = await ownerUpload(noteOwner, "id_proof");
    expect(await profileState(noteOwner)).toEqual({
      verified: false,
      verification_status: "pending",
      verification_note: null,
    });

    // Forge the profile the way an old manual verify would have left it.
    await sql(
      `UPDATE public.profiles
          SET verified = true, verification_status = 'approved', verification_note = 'forged'
        WHERE user_id = $1`,
      [noteOwner],
    );

    // Note-only update: the trigger is UPDATE OF owner_id, status, so profiles is untouched.
    await asUserCommit(admin, () =>
      sql(`UPDATE public.owner_documents SET note = 'saved for later' WHERE id = $1`, [doc]),
    );
    expect(await profileState(noteOwner)).toEqual({
      verified: true,
      verification_status: "approved",
      verification_note: "forged",
    });

    // A status change re-derives everything, including clearing the stale note.
    await adminSetStatus(doc, "approved");
    expect(await profileState(noteOwner)).toEqual({
      verified: false,
      verification_status: "unverified",
      verification_note: null,
    });
  }, 30_000);

  it("backfill recomputes profiles from documents and is idempotent", async () => {
    for (const kind of ["id_proof", "ownership_proof"] as const) {
      await sql(
        `INSERT INTO public.owner_documents (owner_id, kind, storage_path, status, reviewed_at)
         VALUES ($1, $2, $3, 'approved', now())`,
        [backfillOwner, kind, `${backfillOwner}/${randomUUID()}.pdf`],
      );
    }
    expect((await profileState(backfillOwner)).verified).toBe(true);

    // Forge both owners into the wrong state, then let the backfill fix them.
    await sql(
      `UPDATE public.profiles
          SET verified = false, verification_status = 'rejected', verification_note = 'stale'
        WHERE user_id = $1`,
      [backfillOwner],
    );
    await sql(
      `UPDATE public.profiles
          SET verified = true, verification_status = 'approved', verification_note = 'manual'
        WHERE user_id = $1`,
      [backfillEmptyOwner],
    );

    const first = await sql(`SELECT public.backfill_profile_verification() AS n`);
    expect(Number(first.rows[0].n)).toBeGreaterThanOrEqual(2);

    expect(await profileState(backfillOwner)).toEqual({
      verified: true,
      verification_status: "approved",
      verification_note: null,
    });
    expect(await profileState(backfillEmptyOwner)).toEqual({
      verified: false,
      verification_status: "unverified",
      verification_note: null,
    });

    const second = await sql(`SELECT public.backfill_profile_verification() AS n`);
    expect(Number(second.rows[0].n)).toBeGreaterThanOrEqual(2);
    expect((await profileState(backfillOwner)).verified).toBe(true);
    expect((await profileState(backfillEmptyOwner)).verified).toBe(false);
  }, 30_000);

  it("maps missing, pending, rejected and approved documents", async () => {
    expect(await verificationState(randomUUID())).toEqual({
      verified: false,
      verification_status: "unverified",
    });
    expect(await verificationState(stateOwner)).toEqual({
      verified: false,
      verification_status: "unverified",
    });

    const idDoc = await ownerUpload(stateOwner, "id_proof");
    expect(await verificationState(stateOwner)).toEqual({
      verified: false,
      verification_status: "pending",
    });
    const ownDoc = await ownerUpload(stateOwner, "ownership_proof");
    expect(await verificationState(stateOwner)).toEqual({
      verified: false,
      verification_status: "pending",
    });

    await adminSetStatus(idDoc, "approved");
    await adminSetStatus(ownDoc, "approved");
    expect(await verificationState(stateOwner)).toEqual({
      verified: true,
      verification_status: "approved",
    });

    // A newer rejected row becomes the latest of its kind.
    const rejected = await ownerUpload(stateOwner, "ownership_proof");
    await adminSetStatus(rejected, "rejected", "Wrong owner name");
    expect(await verificationState(stateOwner)).toEqual({
      verified: false,
      verification_status: "rejected",
    });
  }, 30_000);
});
