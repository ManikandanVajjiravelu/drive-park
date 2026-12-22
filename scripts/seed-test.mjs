// Seeds the USOP-TEST project with realistic QA data for the map/mockup work:
//   - host (landowner, approved ID + ownership proofs -> Verified host badge)
//   - driver (driver)
//   - admin (driver profile + user_roles admin)
//   - one approved "Seed Test Bay" slot (slot_type 'ev', vehicle_type 'car', covered)
//   - three completed paid bookings (ends 24 / 12 / 3 days ago, 2 h at Rs 100 each) and
//     one review each (5 / 5 / 4 -> rating 4.7, count 3); the 3-days-ago booking is the
//     "recent booking" for the "You booked here" banner.
//
// SAFETY: USOP-TEST only. The script refuses unless TEST_DB_HOST is a bare hostname that
// matches DATABASE_URL's host exactly and is the allowed eu-west-1 test pooler host, and
// it always refuses the production project (ref/host/username). That validation runs
// BEFORE a pg client is created, so a refused run never connects anywhere.
//
// Usage (owner, from the repo root; URL-encode special characters in the password):
//   TEST_DB_HOST=aws-0-eu-west-1.pooler.supabase.com \
//   DATABASE_URL="postgresql://postgres.<test-ref>:YOUR_PASSWORD@aws-0-eu-west-1.pooler.supabase.com:5432/postgres" \
//   node scripts/seed-test.mjs
//
// The generated passwords are printed ONCE to stdout and never stored; save them in a
// password manager. Never paste DATABASE_URL or the passwords into chat, files or docs.
// Cleanup SQL and the full runbook: docs/OPERATIONS.md -> "Seed test project (USOP-TEST)".
//
// The pure helpers below are exported so tests/seed-guard.test.ts can test the host
// guard, password shape and redaction without touching a database.
import { randomBytes, randomUUID } from "node:crypto";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";

export const ALLOWED_TEST_HOSTS = ["aws-0-eu-west-1.pooler.supabase.com"];
export const PRODUCTION_REFS = ["kfldtjrgceagdpuienfw"];
export const PRODUCTION_HOSTS = ["aws-0-ap-south-1.pooler.supabase.com"];
export const MIN_PASSWORD_BYTES = 16;
export const DEFAULT_PASSWORD_BYTES = 24;

/** Deterministic accounts so "user already exists" and cleanup are simple. */
export const SEED_USERS = [
  {
    key: "host",
    email: "seed-host@usop-test.local",
    name: "Seed Host",
    phone: "9000000001",
    role: "landowner",
  },
  {
    key: "driver",
    email: "seed-driver@usop-test.local",
    name: "Seed Driver",
    phone: "9000000002",
    role: "driver",
  },
  {
    key: "admin",
    email: "seed-admin@usop-test.local",
    name: "Seed Admin",
    phone: "9000000003",
    role: "driver",
  },
];
export const SEED_EMAILS = SEED_USERS.map((user) => user.email);

const SLOT = {
  name: "Seed Test Bay",
  approxArea: "Anna Nagar West",
  fullAddress: "1 Seed Test Road",
  lat: 13.085,
  lng: 80.2101,
  hourlyRate: 50,
  dailyRate: 400,
  monthlyRate: 4000,
  photo: "https://images.unsplash.com/photo-1590674899484-d5640e854abe?w=800",
};

// Ends 24 / 12 / 3 days before the run; 2 h each at 50/hr = Rs 100. Reviews are one per
// completed reservation (reviews.reservation_id is unique), created one hour after end.
const BOOKINGS = [
  {
    daysAgo: 24,
    rating: 5,
    comment: "Smooth entry and exit — the covered bay was easy to find.",
  },
  {
    daysAgo: 12,
    rating: 5,
    comment: "Great spot near Anna Nagar; clear directions from the host.",
  },
  {
    daysAgo: 3,
    rating: 4,
    comment: "Good covered bay; slightly tight turning space at the gate.",
  },
];

const BARE_HOST = /^[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?$/;

function normalizeHost(value) {
  return String(value ?? "")
    .trim()
    .toLowerCase()
    .replace(/\.$/, "");
}

/** True for the production project ref/region or a host containing the production ref. */
export function isProductionHost(value) {
  const host = normalizeHost(value);
  if (!host) return false;
  if (PRODUCTION_HOSTS.includes(host)) return true;
  return PRODUCTION_REFS.some((ref) => host === ref || host.includes(ref));
}

/**
 * Validate the seed target without touching any database or process environment.
 * Returns { ok: true, host } or { ok: false, code, message }; messages never include the
 * connection string or its password.
 */
export function validateSeedTarget({ databaseUrl, testDbHost } = {}) {
  const declaredRaw = typeof testDbHost === "string" ? testDbHost.trim() : "";
  if (!declaredRaw) {
    return {
      ok: false,
      code: "missing_test_host",
      message:
        "TEST_DB_HOST is required (the exact USOP-TEST database host, e.g. aws-0-eu-west-1.pooler.supabase.com). Nothing was changed.",
    };
  }
  const declared = normalizeHost(declaredRaw);
  if (!BARE_HOST.test(declared)) {
    return {
      ok: false,
      code: "invalid_test_host",
      message:
        "TEST_DB_HOST must be a bare hostname (no scheme, port, path or credentials). Nothing was changed.",
    };
  }

  const rawUrl = typeof databaseUrl === "string" ? databaseUrl.trim() : "";
  if (!rawUrl) {
    return {
      ok: false,
      code: "missing_database_url",
      message:
        "DATABASE_URL is required (the USOP-TEST Postgres connection string). Nothing was changed.",
    };
  }

  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return {
      ok: false,
      code: "invalid_database_url",
      message:
        "DATABASE_URL is not a valid URL (URL-encode special characters in the password). Nothing was changed.",
    };
  }
  if (parsed.protocol !== "postgres:" && parsed.protocol !== "postgresql:") {
    return {
      ok: false,
      code: "invalid_database_url",
      message:
        "DATABASE_URL must be a postgres:// or postgresql:// connection string. Nothing was changed.",
    };
  }
  const host = normalizeHost(parsed.hostname);
  if (!host) {
    return {
      ok: false,
      code: "invalid_database_url",
      message: "DATABASE_URL has no usable host. Nothing was changed.",
    };
  }

  let username = "";
  try {
    username = decodeURIComponent(parsed.username || "").toLowerCase();
  } catch {
    username = String(parsed.username || "").toLowerCase();
  }
  const refInUsername = PRODUCTION_REFS.some((ref) => username.includes(ref));

  // Production checks run before mismatch/allowlist so a production target is always
  // refused as production, whatever TEST_DB_HOST says.
  if (isProductionHost(host) || isProductionHost(declared) || refInUsername) {
    return {
      ok: false,
      code: "production_host",
      message: `Refusing to seed: ${host || declared} targets the production project/region (or carries its project ref in the username). This script only seeds USOP-TEST. Nothing was changed.`,
    };
  }

  if (host !== declared) {
    return {
      ok: false,
      code: "host_mismatch",
      message: `TEST_DB_HOST (${declared}) does not match the DATABASE_URL host (${host}). Nothing was changed.`,
    };
  }

  if (!ALLOWED_TEST_HOSTS.includes(host)) {
    return {
      ok: false,
      code: "host_not_allowed",
      message: `Refusing to seed: ${host} is not an allowed USOP-TEST host (${ALLOWED_TEST_HOSTS.join(", ")}). Nothing was changed.`,
    };
  }

  return { ok: true, host };
}

/** URL-safe random password (base64url, no padding). Never stored by this script. */
export function generateSeedPassword(bytes = DEFAULT_PASSWORD_BYTES) {
  if (!Number.isInteger(bytes) || bytes < MIN_PASSWORD_BYTES) {
    throw new Error(`Password must use at least ${MIN_PASSWORD_BYTES} random bytes`);
  }
  return randomBytes(bytes).toString("base64url");
}

/** Replace every occurrence of the given secrets in text; used on error messages. */
export function redactSecrets(text, secrets) {
  let output = String(text ?? "");
  const list = [...new Set(secrets.filter((s) => typeof s === "string" && s.length > 0))].sort(
    (a, b) => b.length - a.length,
  );
  for (const secret of list) output = output.split(secret).join("[redacted]");
  return output;
}

async function resolvePgcryptoSchema(client) {
  const { rows } = await client.query(
    `SELECT n.nspname AS schema
       FROM pg_extension e
       JOIN pg_namespace n ON n.oid = e.extnamespace
      WHERE e.extname = 'pgcrypto'`,
  );
  const schema = rows[0]?.schema;
  if (!schema || !/^[a-z_][a-z0-9_]*$/.test(schema)) {
    throw Object.assign(
      new Error(
        "pgcrypto (crypt/gen_salt) is not installed in this database; apply the USOP migrations first.",
      ),
      { code: "NO_PGCRYPTO" },
    );
  }
  return schema;
}

async function hashPassword(client, schema, password) {
  const quoted = `"${schema}"`;
  const { rows } = await client.query(
    `SELECT ${quoted}.crypt($1, ${quoted}.gen_salt('bf', 10)) AS hash`,
    [password],
  );
  const hash = rows[0]?.hash;
  if (typeof hash !== "string" || !hash.startsWith("$2")) {
    throw Object.assign(new Error("Password hashing did not return a bcrypt hash."), {
      code: "HASH_FAILED",
    });
  }
  return hash;
}

async function insertSeedUser(client, user, passwordHash) {
  const id = randomUUID();
  await client.query(
    `INSERT INTO auth.users (
       id, instance_id, aud, role, email, encrypted_password, email_confirmed_at,
       created_at, updated_at, raw_app_meta_data, raw_user_meta_data,
       is_super_admin, confirmation_token, email_change, email_change_token_new, recovery_token
     ) VALUES (
       $1, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
       $2, $3, now(), now(), now(),
       '{"provider":"email","providers":["email"]}'::jsonb,
       $4::jsonb,
       false, '', '', '', ''
     )
     RETURNING id`,
    [
      id,
      user.email,
      passwordHash,
      JSON.stringify({ name: user.name, role: user.role, phone: user.phone }),
    ],
  );
  return id;
}

async function insertOwnerDocument(client, ownerId, kind, adminId) {
  await client.query(
    `INSERT INTO public.owner_documents (owner_id, kind, storage_path, status, reviewed_at, reviewed_by)
     VALUES ($1, $2, $3, 'approved', now(), $4)`,
    [ownerId, kind, `${ownerId}/seed-${randomUUID()}.pdf`, adminId],
  );
}

async function insertSeedSlot(client, ownerId) {
  const { rows } = await client.query(
    `INSERT INTO public.slots (
       owner_id, name, approx_area, full_address, lat, lng,
       hourly_rate, daily_rate, monthly_rate, status, vehicle_type, vehicle_size_limit,
       access_instructions, photos, covered, cctv, disabled_access, cancellation_policy,
       slot_type, base_rate, is_available, approval_status, approved_at, archived
     ) VALUES (
       $1, $2, $3, $4, $5, $6,
       $7, $8, $9, 'open', 'car', 'Sedan / SUV',
       $10, ARRAY[$11]::text[], true, false, false, 'flexible',
       'ev', $7, true, 'approved', now(), false
     )
     RETURNING id, public_lat, public_lng`,
    [
      ownerId,
      SLOT.name,
      SLOT.approxArea,
      SLOT.fullAddress,
      SLOT.lat,
      SLOT.lng,
      SLOT.hourlyRate,
      SLOT.dailyRate,
      SLOT.monthlyRate,
      "Ring the bell at the gate.",
      SLOT.photo,
    ],
  );
  return { id: rows[0].id, publicLat: rows[0].public_lat, publicLng: rows[0].public_lng };
}

/**
 * One completed 2 h booking at Rs 100 with a captured payment and one review.
 * guard_payment_insert only allows non-admins to insert status 'created'; the superuser
 * UPDATE to 'captured' is allowed (guard_payment_update blocks authenticated/anon), which
 * leaves reservation_balance = 0 so get_slots_private reveals the address to the driver.
 */
async function seedCompletedBooking(client, { driverId, slotId, booking, now }) {
  const end = new Date(now.getTime() - booking.daysAgo * 24 * 60 * 60 * 1000);
  const start = new Date(end.getTime() - 2 * 60 * 60 * 1000);
  const { rows } = await client.query(
    `INSERT INTO public.reservations (
       driver_id, slot_id, start_time, end_time, status, rate_type,
       total_price, grand_total, subtotal_amount, gst_amount, amount_charged, final_price,
       vehicle_plate, extended_minutes
     ) VALUES ($1, $2, $3, $4, 'completed', 'hourly', 100, 100, 100, 0, 100, 100, 'TN01SEED', 0)
     RETURNING id`,
    [driverId, slotId, start.toISOString(), end.toISOString()],
  );
  const reservationId = rows[0].id;

  const paymentId = randomUUID();
  await client.query(
    `INSERT INTO public.payments (id, reservation_id, user_id, amount_paise, currency, status, purpose)
     VALUES ($1, $2, $3, 10000, 'INR', 'created', 'booking')`,
    [paymentId, reservationId, driverId],
  );
  await client.query(
    `UPDATE public.payments
        SET status = 'captured', razorpay_order_id = $2, razorpay_payment_id = $3
      WHERE id = $1`,
    [paymentId, `seed_order_${paymentId.slice(0, 8)}`, `seed_pay_${paymentId.slice(0, 8)}`],
  );

  await client.query(
    `INSERT INTO public.reviews (slot_id, driver_id, reservation_id, rating, comment, created_at)
     VALUES ($1, $2, $3, $4, $5, $6)`,
    [
      slotId,
      driverId,
      reservationId,
      booking.rating,
      booking.comment,
      new Date(end.getTime() + 60 * 60 * 1000).toISOString(),
    ],
  );

  return { reservationId, endIso: end.toISOString() };
}

async function main() {
  const target = validateSeedTarget({
    databaseUrl: process.env.DATABASE_URL,
    testDbHost: process.env.TEST_DB_HOST,
  });
  if (!target.ok) {
    console.error(target.message);
    process.exitCode = 1;
    return;
  }

  const databaseUrl = process.env.DATABASE_URL.trim();
  let urlPassword = "";
  try {
    urlPassword = decodeURIComponent(new URL(databaseUrl).password || "");
  } catch {
    urlPassword = "";
  }
  const passwords = Object.fromEntries(
    SEED_USERS.map((user) => [user.key, generateSeedPassword()]),
  );
  const secrets = [
    databaseUrl,
    urlPassword,
    ...Object.values(passwords),
    ...Object.values(passwords).map((value) => encodeURIComponent(value)),
  ].filter(Boolean);

  console.log(`Target: USOP-TEST database host ${target.host}`);
  const client = new pg.Client({
    connectionString: databaseUrl,
    ssl: { rejectUnauthorized: false },
  });
  let inTx = false;

  try {
    await client.connect();
    const schema = await resolvePgcryptoSchema(client);

    await client.query("BEGIN");
    inTx = true;

    const existing = await client.query(
      `SELECT email FROM auth.users WHERE email = ANY($1::text[]) ORDER BY email`,
      [SEED_EMAILS],
    );
    if (existing.rows.length > 0) {
      await client.query("ROLLBACK");
      inTx = false;
      const emails = existing.rows.map((row) => row.email).join(", ");
      console.error(`Seed refused: seed users already exist (${emails}).`);
      console.error(
        'Run the cleanup SQL in docs/OPERATIONS.md -> "Seed test project (USOP-TEST)" -> Cleanup first. Nothing was changed.',
      );
      process.exitCode = 1;
      return;
    }

    const ids = {};
    for (const user of SEED_USERS) {
      const hash = await hashPassword(client, schema, passwords[user.key]);
      ids[user.key] = await insertSeedUser(client, user, hash);
    }

    // user_roles has no FK to auth.users; the admin capability is this row alone.
    await client.query(`INSERT INTO public.user_roles (user_id, role) VALUES ($1, 'admin')`, [
      ids.admin,
    ]);

    // 0011 gate: both latest owner_documents must be approved before an approved slot can
    // be inserted (guard_slot_requires_verified_owner has no superuser bypass).
    await insertOwnerDocument(client, ids.host, "id_proof", ids.admin);
    await insertOwnerDocument(client, ids.host, "ownership_proof", ids.admin);

    const slot = await insertSeedSlot(client, ids.host);

    const now = new Date();
    const seededBookings = [];
    for (const booking of BOOKINGS) {
      seededBookings.push(
        await seedCompletedBooking(client, {
          driverId: ids.driver,
          slotId: slot.id,
          booking,
          now,
        }),
      );
    }

    const stats = await client.query(
      `SELECT s.rating,
              (SELECT count(*)::int FROM public.reviews r
                WHERE r.slot_id = s.id AND r.hidden = false) AS review_count
         FROM public.slots s
        WHERE s.id = $1`,
      [slot.id],
    );
    const rating = Number(stats.rows[0]?.rating ?? 0);
    const reviewCount = Number(stats.rows[0]?.review_count ?? 0);

    await client.query("COMMIT");
    inTx = false;

    const recent = seededBookings[seededBookings.length - 1];
    console.log("");
    console.log("==============================================================");
    console.log(" SAVE THESE PASSWORDS NOW — shown once, never stored by this script");
    console.log("==============================================================");
    for (const user of SEED_USERS) {
      console.log(`  ${user.key.padEnd(6)} ${user.email}  ${passwords[user.key]}`);
    }
    console.log("  (store them in a password manager; never paste them in chat or files)");
    console.log("");
    console.log("Seed summary (USOP-TEST only):");
    for (const user of SEED_USERS) {
      const note =
        user.key === "host"
          ? "landowner; owner_documents approved -> Verified host badge"
          : user.key === "driver"
            ? "driver; owns the 3 completed bookings and reviews"
            : "driver profile + user_roles admin; visit /admin after signing in";
      console.log(`  ${user.key.padEnd(6)} ${user.email}  (${note})`);
    }
    console.log(
      `  slot    ${slot.id}  "${SLOT.name}", ${SLOT.approxArea}  |  public_lat ${slot.publicLat}, public_lng ${slot.publicLng} (generated 150-300 m offset; never insert public_*)`,
    );
    console.log(
      `  reviews ${reviewCount} visible  |  slots.rating ${rating.toFixed(1)}  (ratings 5, 5, 4)`,
    );
    console.log(
      `  bookings ${seededBookings.length} completed (ends 24 / 12 / 3 days ago), Rs 100 each with captured payments`,
    );
    console.log(
      `  ids     ${seededBookings.map((booking) => booking.reservationId).join(", ")}`,
    );
    console.log(
      `  recent  ${recent.reservationId}  (ended ${recent.endIso}; for "You booked here 3 days ago")`,
    );
    console.log("");
    console.log(
      'Before re-seeding or finishing QA: run the cleanup SQL in docs/OPERATIONS.md -> "Seed test project (USOP-TEST)" -> Cleanup.',
    );
  } catch (error) {
    let rollbackNote = "";
    if (inTx) {
      try {
        await client.query("ROLLBACK");
      } catch {
        rollbackNote = " Rollback could not be confirmed — check the database before re-running.";
      }
    }
    const code = typeof error?.code === "string" ? error.code : "error";
    const message = redactSecrets(error?.message ?? String(error), secrets)
      .replace(/\s+/g, " ")
      .slice(0, 600);
    console.error(`Seed failed (${code}): ${message}`);
    console.error(`Nothing was written to the database.${rollbackNote}`);
    process.exitCode = 1;
  } finally {
    await client.end().catch(() => {});
  }
}

const isDirectRun = (() => {
  if (!process.argv[1]) return false;
  try {
    const invoked = resolve(process.argv[1]);
    const self = fileURLToPath(import.meta.url);
    return process.platform === "win32"
      ? invoked.toLowerCase() === self.toLowerCase()
      : invoked === self;
  } catch {
    return false;
  }
})();

if (isDirectRun) await main();
