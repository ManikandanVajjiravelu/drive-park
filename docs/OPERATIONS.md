# Operations

Runbooks for scheduled and infrastructure-adjacent jobs. Everything here is performed by
the repository owner; the coding agent never runs SQL, never stores tokens and never edits
secrets. Secrets stay out of chat, issues, commits, docs and screenshots (see
[WORKFLOW.md](WORKFLOW.md)).

## Arrival reminders

Sends one reminder to the driver for each settled upcoming booking whose start time is
**20–40 minutes away**: one email (`arrival-reminder` template, via Resend) and one in-app
notification (`notifications.type = 'arrival_reminder'`).

- **Claiming:** `POST /api/public/cron/reminders` calls `public.claim_due_reminders(now())`,
  which atomically stamps `reservations.reminder_sent_at`. A booking is claimed once, so
  overlapping or repeated runs never send a second reminder.
- **Due predicate:** `status = 'upcoming'` **and** `reservation_balance(id) >= 0` (paid in
  full or free — the same "settled" rule the reservation-lifecycle cron uses), **and**
  `start_time` in `[now + 20 min, now + 40 min]` (inclusive). Unpaid holds, legacy unpaid
  rows, cancelled/completed/active/disputed bookings and already-reminded rows are skipped.
- **Best effort:** if the email fails (provider error, timeout, missing driver email) the
  claim is **kept**, the run reports it under `failed`, and it is **not** retried — drivers
  cannot be spammed. The in-app notification is still written for every claimed row.
- **Response:** `200 {"ok":true,"claimed":N,"sent":N,"failed":N}` (emails accepted / not
  accepted). `401 Unauthorized` = bad or missing token; `503 {"ok":false,"error":"email_not_configured"}`
  = `RESEND_API_KEY` missing (nothing is claimed); `500 {"ok":false,"error":"claim_failed"}`
  = claim RPC failed. All responses are `Cache-Control: no-store`.
- **No PII in logs:** only `[reminders] ... reason=<fixed code>` and `[email] ...` lines
  with fixed reasons/status; no tokens, emails, reservation/driver ids, slot names or
  message bodies are logged. Logs live in Cloudflare Workers logs.
- **No index:** the claim scans `reservations` for `reminder_sent_at IS NULL`, `status =
  'upcoming'` and the `start_time` window. The table is small and the job runs at most every
  5 minutes, so no index is added; add a partial index only if `reservations` grows enough
  to make the scan show up in query stats.
- **Payments cron:** deferred. The GitHub workflow runs only reminders; a payments
  maintenance job is added later once Razorpay is configured in production.

### Prerequisites

1. Migration `0028_reminder_sent_at.sql` applied to **usop-test first**, then **usop-prod**,
   via `node scripts/apply-sql.mjs --target=test` then
   `node scripts/apply-sql.mjs --target=prod --confirm-production` (never paste statements into
   a dashboard; target guard and production host typing are required — see `docs/WORKFLOW.md`). The migration
   ends with `notify pgrst, 'reload schema'` so PostgREST can call the new RPC on both
   projects. After applying, verify on usop-test that
   `supabaseAdmin.rpc("claim_due_reminders", { now_ts: new Date().toISOString() })` responds
   (a plain call with no due rows returns `[]`, not "function not found").
2. `RESEND_API_KEY` set in Cloudflare (Workers secrets) and the `usop.in` sender verified in
   Resend — see the email delivery notes in `docs/RELEASE.md`.
3. `https://usop.in` reachable (the workflow calls the production route; `workflow_dispatch`
   on a non-production deployment is not wired).

### One-time setup: reminders token

The endpoint authenticates with a bearer token compared against the SHA-256 hash stored in
`public.internal_tokens` (same `verify_internal_token` mechanism as the payments cron token;
migration 0003). Only the **hash** goes into the database; only the **raw token** goes into
the GitHub secret. Neither is stored in this repository.

**1. Generate a token and its SHA-256 hash** (PowerShell; token is 64 hex characters, which
clears the 32-character minimum):

```powershell
$token = ([guid]::NewGuid().ToString('N') + [guid]::NewGuid().ToString('N'))
$token
$sha = [System.Security.Cryptography.SHA256]::Create()
-join ($sha.ComputeHash([System.Text.Encoding]::UTF8.GetBytes($token)) | ForEach-Object { $_.ToString('x2') })
```

Copy the token once into a password manager and into the GitHub secret below; copy the
64-character lowercase hex hash into the SQL below. Do not paste either value into chat,
issues, commits or this file. Hash the exact token string with no spaces or newline.

**2. Insert the hash** — owner runs this in the **Supabase SQL Editor** on usop-test first,
then usop-prod (never the agent, never `apply-sql.mjs`):

```sql
INSERT INTO public.internal_tokens (name, token_sha256)
VALUES ('reminders_cron', '<SHA256_HEX>')
ON CONFLICT (name) DO UPDATE SET token_sha256 = EXCLUDED.token_sha256;
```

`public.internal_tokens` is service-role only; the SQL editor runs as the project owner.
Verify with `SELECT name, created_at FROM public.internal_tokens WHERE name = 'reminders_cron';`
(never select or share `token_sha256` unnecessarily).

**3. Add the GitHub secret:** repository **Settings → Secrets and variables → Actions → New
repository secret**, name `CRON_REMINDERS_TOKEN`, value = the **raw token** (not the hash).
No leading/trailing spaces or newline. The same value is used for usop-test and usop-prod;
to rotate per environment, use a separate secret/workflow per environment.

### Running it

- **Automatic:** `.github/workflows/cron.yml` runs `POST https://usop.in/api/public/cron/reminders`
  every 5 minutes (`*/5 * * * *`). The workflow has `permissions: {}`, concurrency group
  `reminders-cron` (`cancel-in-progress: false`), a 5-minute job timeout and a 60-second
  `curl --max-time`. The token is passed only as a request header; it is never echoed and
  `curl` runs without `-v` or `--verbose`. `--fail` makes any non-2xx response fail the run.
- **Manual:** Actions → **Reminders cron** → **Run workflow** (branch `main`) → **Run
  workflow**. Use this to test the token/endpoint without waiting for the schedule.

Because `curl` runs with `--silent`, the response body is not printed in the Actions log;
the run is green only when the endpoint returns 2xx (a 401/503/500 fails the step).

### Checking that it ran

- **GitHub Actions:** the run history shows each scheduled and manual run, its duration and
  success/failure of the "Trigger arrival reminders" step. A red run means 401/503/500 —
  see Troubleshooting.
- **Database (SQL Editor, read-only queries):**

```sql
-- Bookings whose reminder has been claimed; reminder_sent_at is never cleared automatically.
SELECT id, start_time, status, reminder_sent_at
  FROM public.reservations
 WHERE reminder_sent_at IS NOT NULL
 ORDER BY reminder_sent_at DESC
 LIMIT 20;

-- In-app reminders written for drivers.
SELECT user_id, type, title, link, created_at
  FROM public.notifications
 WHERE type = 'arrival_reminder'
 ORDER BY created_at DESC
 LIMIT 20;
```

- **Email:** Resend dashboard → Logs/Emails for the `arrival-reminder` sends; a claimed row
  with `failed` in the run means Resend rejected/timed out or the driver has no email.
  Failed emails are not retried. To intentionally re-send for one booking, clear its claim
  as the owner (`UPDATE public.reservations SET reminder_sent_at = NULL WHERE id = '<id>';`)
  and let the next run claim it again — only do this for a specific booking during its
  20–40 minute window, and never in bulk by accident.
- **Pure tests:** `bun run test` covers the template, route handler (mocked provider) and
  formatter.
- **Database test (usop-test only, after 0028 is applied):**

```bash
RUN_DB_TESTS=1 bunx vitest run tests/reminders.db.test.ts
```

with the usop-test `PG*` variables set (`PGHOST`, `PGUSER`, `PGPASSWORD`, `PGDATABASE`,
`PGPORT`, `PGSSL` if needed). Without `RUN_DB_TESTS=1` and `PGHOST` the file self-skips, so
CI stays green. `bun run test:db` does not list it; run the command above explicitly.

### Token rotation

Rotate immediately if the raw token or the hash is ever exposed (chat, commit, log, screen).

1. Generate a new token + hash (PowerShell steps above).
2. Owner updates the hash in the SQL Editor on usop-test, then usop-prod:
   ```sql
   INSERT INTO public.internal_tokens (name, token_sha256)
   VALUES ('reminders_cron', '<NEW_SHA256_HEX>')
   ON CONFLICT (name) DO UPDATE SET token_sha256 = EXCLUDED.token_sha256;
   ```
   The old token stops working as soon as the hash is replaced (one hash per name).
3. Update the GitHub secret `CRON_REMINDERS_TOKEN` to the new raw token (same name).
4. Run **workflow_dispatch**; a green run with the new secret and old token rejected proves
   the rotation. Never leave the old secret/token active in a second place.
5. If a token was exposed, follow the rotation rule in [WORKFLOW.md](WORKFLOW.md).

### GitHub schedule caveats

- Scheduled workflows have a **minimum interval of 5 minutes**; `*/5` is already the floor.
- Runs are **queued and can be delayed** (often a few minutes, longer under GitHub load).
  If a booking's start time never falls inside a run's `[now+20m, now+40m]` window — for
  example during a long Actions outage, a disabled workflow, or the 60-day pause below —
  that booking gets **no** reminder. There is no catch-up pass by design (the window bounds
  what counts as an arrival reminder).
- Scheduled workflows only run on the **default branch** and are **disabled automatically
  after 60 days of repository inactivity**. Re-enable from the Actions tab (or run
  **workflow_dispatch**) after a long quiet period.
- The `reminders-cron` concurrency group keeps runs from overlapping; a run queued while
  another is still going waits instead of cancelling the active one.
- `workflow_dispatch` only appears for workflows present on the default branch.

### Troubleshooting

| Symptom | Likely cause / action |
| --- | --- |
| `401 Unauthorized` in the workflow | Missing/mismatched `CRON_REMINDERS_TOKEN`, or the SQL hash is not the exact lowercase SHA-256 hex of the exact token (no spaces/newline). Regenerate both and verify the hash; confirm the GitHub secret is the raw token, not the hash. |
| `503 {"ok":false,"error":"email_not_configured"}` | `RESEND_API_KEY` is missing or blank in Cloudflare Workers secrets. The route does not claim rows in this case. Set the secret and redeploy if needed. |
| `500 {"ok":false,"error":"claim_failed"}` | `claim_due_reminders` RPC failed or is not visible to PostgREST. Confirm 0028 was applied via `apply-sql.mjs` (both projects) and that `notify pgrst, 'reload schema'` ran; verify with `supabaseAdmin.rpc("claim_due_reminders", { now_ts: ... })` on usop-test. Check the service_role execute grant. |
| Run is green but no email | Look for `[reminders] email not sent reason=...` / `[email] send failed ...` lines in Cloudflare logs, then Resend dashboard/domain verification. `reason=no_email` = driver has no auth email; `provider_error`/`timeout`/`bad_request` = Resend. Failed sends keep the claim and are not retried. |
| Run is green, `failed` > 0, no in-app notification | `[reminders] notification not saved reason=db_error` in Cloudflare logs — a DB write error for that row; email counts are unaffected. Check DB health and the service-role key. |
| `reminder_sent_at` set twice? | It cannot be claimed twice; verify with the SQL above. Clearing `reminder_sent_at` manually is the only way to re-arm a booking (owner-only, intentional). |

### Rollback

- **Stop sending:** disable the **Reminders cron** workflow (Actions → workflow → `…` →
  Disable workflow) or remove `.github/workflows/cron.yml`; the endpoint is only reachable
  with the internal token, and the token can be rotated/removed from `internal_tokens`.
- **Schema:** migration 0028 is additive (`reminder_sent_at` column + `claim_due_reminders`
  function, service-role only). Leaving it in place is safe if reminders are paused. If the
  objects must be removed, disable the workflow first and then, as the owner in the SQL
  Editor: `DROP FUNCTION public.claim_due_reminders(timestamptz);` and
  `ALTER TABLE public.reservations DROP COLUMN reminder_sent_at;` — this discards reminder
  state and breaks the route if it is still deployed, so only do it after the workflow is
  off and the route is removed or redeployed.
- **Payments job:** not part of this workflow yet; add it later when Razorpay is configured.

## Seed test project (USOP-TEST)

`scripts/seed-test.mjs` creates a small, realistic QA dataset on **USOP-TEST only** for the
map/mockup work: a verified host, a driver, an admin, one approved EV/covered slot, three
completed paid bookings and three reviews so rating, review count and "You booked here 3
days ago" render with real data. It is not a migration and changes no schema or app code.
Never run it against USOP-PROD.

### What it creates

| Row | Details |
| --- | --- |
| Users | `seed-host@usop-test.local` (landowner), `seed-driver@usop-test.local` (driver), `seed-admin@usop-test.local` (driver profile + `user_roles` admin). All three can sign in at `/auth` with their generated password. |
| Host proofs | Approved `id_proof` + `ownership_proof` in `owner_documents` (reviewed by the seed admin), so 0011's gate passes and 0027 marks the host verified. |
| Slot | **Seed Test Bay** — `Anna Nagar West`, `1 Seed Test Road` (private, owner-only), `lat 13.0850 / lng 80.2101` (exact, private), `slot_type='ev'`, `vehicle_type='car'`, `covered=true`, `cctv=false`, `disabled_access=false`, `cancellation_policy='flexible'`, `hourly_rate 50`, `daily_rate 400`, `monthly_rate 4000`, `base_rate 50`, `status='open'`, `approval_status='approved'`, `archived=false`, `is_available=true`, one https photo. The public pin is **not** supplied by the script: `public_lat`/`public_lng` are `GENERATED ALWAYS` columns (150–300 m fuzz from `lat`/`lng` + the secret `approx_seed`). |
| Bookings | 3 completed 2 h bookings at ₹100 each (ends 24 / 12 / 3 days ago), each with a captured payment (10000 paise). The 3-days-ago booking is the "recent booking". |
| Reviews | 3 reviews by the seeded driver, one per completed booking (5 / 5 / 4) → `slots.rating = 4.7`, visible review count 3. `reviews.reservation_id` is unique, so one completed booking per review. |
| Admin access | `profiles.role='driver'` + `user_roles(role='admin')` only. There is no `/admin` link in the nav; sign in as the admin and open `/admin` directly. |

Not seeded: upcoming/active bookings, favourites, refunds, hidden/reported reviews, real
inbox delivery (the `.local` addresses cannot receive email; no reminders are due for
completed bookings). The reservation inserts also create the normal in-app notifications
for the seeded driver and host.

The driver has captured payments on completed bookings (`reservation_balance = 0`), so
`get_slots_private` legitimately reveals the full address/access instructions to that
driver — useful for checking post-booking detail and the "You booked here" state.

### Prerequisites

- All migrations are applied on USOP-TEST (the script needs `owner_documents`,
  `user_roles`, `payments`, `reviews`, the 0011 guard, 0027 verification sync and 0028
  `reminder_sent_at`; 0011/0027/0028 are already on the project once `apply-sql.mjs` has
  run).
- `pgcrypto` is installed (the initial migration and `extensions.digest` already rely on
  it); the script resolves the extension's schema and uses `<schema>.crypt` /
  `<schema>.gen_salt('bf', 10)`.
- Node dependencies are installed (`pg` is an existing **devDependency**; no new package
  is added). Run from the repo root with `node`, like `scripts/apply-sql.mjs`.
- No paid API keys or app env vars are needed. The only env vars read are `TEST_DB_HOST`
  and `DATABASE_URL`.

### Environment variables (only these two)

| Variable | Value |
| --- | --- |
| `TEST_DB_HOST` | Bare hostname of USOP-TEST: `aws-0-eu-west-1.pooler.supabase.com` (no scheme, port, path or credentials). |
| `DATABASE_URL` | USOP-TEST pooler connection string: `postgresql://postgres.<test-ref>:YOUR_PASSWORD@aws-0-eu-west-1.pooler.supabase.com:5432/postgres`. URL-encode special characters in the password. Never commit it or paste it into chat. |

The allowlist in the script is exactly `aws-0-eu-west-1.pooler.supabase.com`. If
USOP-TEST moves to another host, update `ALLOWED_TEST_HOSTS` in `scripts/seed-test.mjs`
(never add a production host).

### Usage

Bash / Git Bash:

```bash
TEST_DB_HOST=aws-0-eu-west-1.pooler.supabase.com \
DATABASE_URL="postgresql://postgres.<test-ref>:YOUR_PASSWORD@aws-0-eu-west-1.pooler.supabase.com:5432/postgres" \
node scripts/seed-test.mjs
```

PowerShell:

```powershell
$env:TEST_DB_HOST = "aws-0-eu-west-1.pooler.supabase.com"
$env:DATABASE_URL = "postgresql://postgres.<test-ref>:YOUR_PASSWORD@aws-0-eu-west-1.pooler.supabase.com:5432/postgres"
node scripts/seed-test.mjs
```

Safety behaviour (checked **before** any database connection is created):

- `TEST_DB_HOST` unset/blank → refused; not a bare hostname → refused.
- `DATABASE_URL` missing/invalid → refused; its value/password is never printed.
- `TEST_DB_HOST` ≠ `DATABASE_URL` host → refused (hosts are compared case-insensitively
  with a trailing dot allowed).
- Production is always refused: the project ref `kfldtjrgceagdpuienfw` (as a host, inside
  `db.<ref>.supabase.co`, or in the URL username `postgres.<ref>`) and the production
  `aws-0-ap-south-1.pooler.supabase.com` host. A production `TEST_DB_HOST` is refused too.
- Any host not on the allowlist → refused.
- If any seed email already exists → refused, with a pointer to the cleanup SQL below.
- No client is created for a refused target, so a refused run never touches any database.

The seed itself is one transaction: on any error it rolls back (nothing is written) and
prints only the Postgres error code plus a redacted message. It never prints
`DATABASE_URL`, its password, password hashes or exact lat/lng — the summary shows only
the generated `public_lat`/`public_lng`. `TEST_DB_HOST` and the hostname are printed.

### Passwords

The script prints the three emails and their generated passwords **once** to stdout, under
a "SAVE THESE PASSWORDS NOW" banner. Passwords are never written to a file and are not
retrievable from the database or from this repo.

- Copy them straight into a password manager; do not paste them into chat, issues, commits,
  docs or screenshots.
- Sign in at `/auth` with the email + password. The host lands in the owner flow, the
  driver in the driver map/bookings flow, the admin at `/admin` (no nav link).
- The `@usop-test.local` addresses cannot receive email; that is intentional.
- Delete the accounts with the cleanup SQL when QA is done (or at least reset the
  passwords). See "Troubleshooting" if sign-in is refused.

### How it writes (privileged seed path)

The script connects as the project owner, the same privileged connection used by
`scripts/apply-sql.mjs` and the database tests. Application clients still cannot insert
reservations, payments or reviews directly: guard triggers and RLS stay in force, and
`is_privileged()` / the owner role is what lets this seed through. Every guard that has no
privileged bypass still applies (notably 0011's verified-owner gate, which is why the
approved documents are inserted first). The two payments follow the same
insert-`created`-then-superuser-update-`captured` pattern as the reminders DB fixture, so
the seeded bookings are fully paid (`reservation_balance = 0`) and the driver's paid
completed booking can legitimately reveal the address through `get_slots_private`.
Exact `lat`/`lng` are written on the slot row (owner-side), while `public_lat`/`public_lng`
are generated; only the public fuzz coordinates appear in the printed summary.

### 0011 gate (why documents are inserted first)

`guard_slot_requires_verified_owner()` requires the host's latest `id_proof` and latest
`ownership_proof` in `public.owner_documents` to both be `status='approved'` before an
approved slot can be inserted — for every caller, with no superuser bypass. The script
inserts both approved documents (storage paths `hostId/seed-<uuid>.pdf`, reviewed by the
seed admin) **before** the slot, so the insert passes; 0027's sync trigger then marks the
host verified, which is what renders the Verified host badge on the seeded slot.

### Cleanup (USOP-TEST only)

Run in the **Supabase SQL Editor on USOP-TEST** (never on production). Order matters:
`user_roles` has no foreign key to `auth.users`, so it is deleted explicitly first; the
rest follow the dependency chain and the final `auth.users` delete clears profiles,
favourites, notifications, payments and the remaining child rows.

```sql
-- Seed cleanup — USOP-TEST only. Order: user_roles -> reviews -> notifications ->
-- payments -> reservations -> owner_documents -> slots -> auth.users.

-- 1. user_roles (no FK to auth.users; must be explicit)
DELETE FROM public.user_roles
 WHERE user_id IN (
   SELECT id FROM auth.users
    WHERE email IN ('seed-host@usop-test.local','seed-driver@usop-test.local','seed-admin@usop-test.local')
 );

-- 2. reviews on the seeded slot or by the seeded driver
DELETE FROM public.reviews
 WHERE slot_id IN (
   SELECT s.id FROM public.slots s
    JOIN auth.users u ON u.id = s.owner_id
    WHERE u.email = 'seed-host@usop-test.local'
 )
 OR driver_id IN (
   SELECT id FROM auth.users WHERE email = 'seed-driver@usop-test.local'
 );

-- 3. notifications for the seed users
DELETE FROM public.notifications
 WHERE user_id IN (
   SELECT id FROM auth.users
    WHERE email IN ('seed-host@usop-test.local','seed-driver@usop-test.local','seed-admin@usop-test.local')
 );

-- 4. payments for the seeded bookings / driver
DELETE FROM public.payments
 WHERE user_id IN (
   SELECT id FROM auth.users WHERE email = 'seed-driver@usop-test.local'
 )
 OR reservation_id IN (
   SELECT r.id FROM public.reservations r
    WHERE r.driver_id IN (SELECT id FROM auth.users WHERE email = 'seed-driver@usop-test.local')
       OR r.slot_id IN (
         SELECT s.id FROM public.slots s
          JOIN auth.users u ON u.id = s.owner_id
          WHERE u.email = 'seed-host@usop-test.local'
       )
 );

-- 5. reservations
DELETE FROM public.reservations
 WHERE driver_id IN (
   SELECT id FROM auth.users WHERE email = 'seed-driver@usop-test.local'
 )
 OR slot_id IN (
   SELECT s.id FROM public.slots s
    JOIN auth.users u ON u.id = s.owner_id
    WHERE u.email = 'seed-host@usop-test.local'
 );

-- 6. owner documents
DELETE FROM public.owner_documents
 WHERE owner_id IN (
   SELECT id FROM auth.users WHERE email = 'seed-host@usop-test.local'
 );

-- 7. slots
DELETE FROM public.slots
 WHERE owner_id IN (
   SELECT id FROM auth.users WHERE email = 'seed-host@usop-test.local'
 );

-- 8. auth users (cascades profiles, favorites, notifications, payments, etc.)
DELETE FROM auth.users
 WHERE email IN ('seed-host@usop-test.local','seed-driver@usop-test.local','seed-admin@usop-test.local');

-- Verify (both should be 0)
SELECT count(*) AS seed_users_remaining
  FROM auth.users
 WHERE email IN ('seed-host@usop-test.local','seed-driver@usop-test.local','seed-admin@usop-test.local');

SELECT count(*) AS seed_slots_remaining
  FROM public.slots
 WHERE name = 'Seed Test Bay';
```

If the script says a seed user already exists, run this cleanup first (or delete those
three accounts manually), then re-run the seed. The cleanup only touches the three
deterministic seed emails and the slot owned by the seeded host; other demo/test data on
USOP-TEST (for example the original `seed-owner@usop.local` demo rows) is not affected.

### Troubleshooting

| Symptom | Likely cause / action |
| --- | --- |
| `Seed refused: ... production ...` / `host_mismatch` / `host_not_allowed` | Wrong `TEST_DB_HOST`/`DATABASE_URL` pair, a production value, or a non-allowlisted test host. Nothing was connected to; fix the env and retry. |
| `Seed refused: seed users already exist (...)` | Run the cleanup SQL above, then re-run. |
| `Seed failed (NO_PGCRYPTO)` | `pgcrypto` is missing from the project. Check that the USOP migrations were applied with `apply-sql.mjs`; do not install extensions ad hoc. |
| `Seed failed (23505)` on `auth.users` | An email insertion raced an existing row; run cleanup and retry. |
| `Seed failed (42P01)` (undefined table) | Migrations are not applied on this project, or `DATABASE_URL` points at the wrong project — check the host and the migration state. |
| Sign-in with a seeded email/password fails | Direct `auth.users` rows are inserted with the demo-seed pattern (bcrypt `crypt` + `email_confirmed_at`, no `auth.identities` row). Confirm `email_confirmed_at` is set and `encrypted_password` starts with `$2`. If Supabase still refuses the login, that is a follow-up decision (create the users via the Supabase admin API, or add an `auth.identities` row) — do **not** hand-edit passwords into the script. Delete the seeded users with the cleanup SQL and re-seed/fix separately. |
| `Test failed` for `tests/seed-guard.test.ts` | It is a pure test (no DB); run `node_modules/.bin/vitest run tests/seed-guard.test.ts` or `bun run test`. |
| Data looks stale after re-running | A completed booking/review pair cannot be inserted twice (unique `reviews.reservation_id`); run the cleanup SQL and seed again. |

### Production-host refusal note

The script never seeds production. The production project is identified by the ref
`kfldtjrgceagdpuienfw` (host, `db.<ref>.supabase.co`, or pooler username `postgres.<ref>`)
and the production pooler host `aws-0-ap-south-1.pooler.supabase.com`; all are refused
before a `pg` client is created. The allowlist additionally limits runs to
`aws-0-eu-west-1.pooler.supabase.com`. Do not weaken these checks or add a production host
to the allowlist. This is a local owner-run script; it is not wired into CI, the app, or
any cron/workflow.
