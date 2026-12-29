# USOP-002A/002B — A1 reconciliation, guarded rollback, and DB-target safety (proposed, staging-validated locally)

**Status:** Proposed and validated in an isolated local staging harness. **Not applied to
remote staging, USOP-TEST or production. Uncommitted.** No production writes, deletions,
rollback, deployments, commits, pushes or merges occurred. Production remains exactly as
found in USOP-002. Remote staging validation is **blocked** on missing USOP-TEST database
credentials (§6); stop before any production action and wait for engineering-lead approval.

## 1. Root cause (A1, verified in USOP-002)

A1 reservation `fd445a29-4bdd-45cd-a48f-39061160ff8d` (slot
`788468f6-c49b-4bc3-b4cb-225e4d4b6424`, bay A1, total ₹288) was manually cancelled with a
status-only update (`UPDATE public.reservations SET status = $1 WHERE status = $2`, 1 row,
as evidenced by USOP-002 `pg_stat_statements`). That cleared the open-booking count and
fired `reservations_sync_occupancy` (`occupied_slots=0`), but did **not** replicate the
reservation-expiry contract:

- `expire_unpaid_reservations()` (`drizzle/migrations/0002_money_handling_hardening.sql:208`)
  sets `status='cancelled'`, `payment_expires_at=NULL`, `final_price=0`, releases promos and
  logs a `hold_expired` event (`system`). It does not change `amount_charged`.
- `cancelBooking()` (`src/lib/bookings.server.ts:604-664`) is the driver path for upcoming
  bookings and logs `cancelled`; A1 was already past its start and ineligible.
- `reservation_balance()` (`0002_money_handling_hardening.sql:88-93`) subtracts
  `COALESCE(final_price, total_price)`; `final_price=NULL` on a cancelled ₹288 booking with
  no payments gives **−28800** paise.
- `advance_reservations()` only settles `reservation_balance >= 0`; A1 was never completed
  by the lifecycle cron, and the payments-expiry cron is not scheduled.

**Resulting production state (still unchanged):** `status='cancelled'`,
`payment_expires_at=2026-12-16T14:13:53.445Z`, `final_price=NULL`, 0 payment events,
`amount_charged=288`, balance `-28800`; all 12 fixtures archived/unavailable; `mypalce`
pending; payments/refunds 0/0. `amount_charged=288` is a pre-existing anomaly shared with
A2/A11 (no payments) and is intentionally left untouched.

## 2. Controlled one-off, not a migration (decision)

USOP-002A proposed a new `drizzle/migrations/0029_*` data migration. USOP-002B evaluates that
and **converts the A1 correction to a controlled one-off SQL file** under
`scripts/usop-002a/`, with the journal and migration history unchanged (last migration
remains `0028_reminder_sent_at`).

Why one-off is the right shape:

- The repair is keyed to a **production-specific fixture reservation UUID, exact expiry
  timestamp and ₹288 total**. On a fresh or future database it is permanently a no-op; as a
  migration it would pollute schema history and be replayed by `apply-sql` on every
  environment forever.
- It is an operational data reconciliation with backup/approval/verification gates, not
  forward schema design. Migrations should describe schema/guards, not one row's cleanup.
- Keeping it out of `usop_applied_migrations` means no fake "schema version" and no
  automatic application on deploy. Execution is explicit via
  `scripts/apply-sql.mjs --target=... --file ...`; idempotent re-run still works.
- `payment_events` is append-only; the repair appends one truthful reconciliation event, not
  a backdated historical event. That is an operational act, not schema history.
- If rollback is ever needed, it is likewise a guarded one-off (not a migration) that can be
  run only with explicit approval and target protection.

Trade-off: the repair is not auto-applied at deploy; an approved operator must run it with
the target guard after backup. That is acceptable and safer for this single-row fix.

## 3. Proposed file-level diff

Full patch is exported to `test-results/usop-002a/proposed.diff` (gitignored evidence); the
working-tree diff itself is authoritative. No content is staged/committed. See the delivery
message for the exact `git status` / diff-stat and the USOP-002A “four vs five files”
reconciliation.

**Modified**
- `scripts/apply-sql.mjs` — explicit target guard, interactive production host typing,
  `--file` controlled one-off mode (not recorded in `usop_applied_migrations`), dry-run
  listing, unknown-argument rejection.
- `docs/WORKFLOW.md` — target guard, production host typing, one-off `--file` rule.
- `docs/OPERATIONS.md` — apply-sql invocation note for target flags.

**New**
- `scripts/db-target-guard.mjs` — pure, testable URL target classification and CLI parsing.
- `scripts/usop-002a/reconcile-a1.sql` — idempotent controlled one-off A1 reconciliation.
- `scripts/usop-002a/rollback-test-bays.sql` — guarded one-off rollback (canonical A5,
  `archived=false`, `is_available=true`, `status='open'`, 12-row lock/update assertions).
- `scripts/usop-002a/staging-harness.mjs` — tracked, reproducible local PGlite staging test.
- `tests/db-target-guard.test.ts` — unit + CLI refusal tests for the guard.
- `tests/usop-002a-remediation.test.ts` — SQL invariant regression tests (canonical IDs,
  A5 fix, guard/row-count checks, no deletes/approval edits, audit event shape).
- `docs/usop-002a-remediation.md` — this runbook.

**Not in the diff:** any `0029_*` migration or journal entry (the USOP-002A proposal's
migration is removed; journal is back to `0028`); application code; package/lockfiles;
RLS/triggers/functions; production data. `payment_events` append-only and all security
policies remain unchanged.

**USOP-002A “four vs five files” reconciliation:** the USOP-002A proposed source diff
contained **four** files (the then-proposed `0029` migration, `_journal.json`, rollback SQL
and `docs/usop-002a-remediation.md`); its execution summary also showed the **gitignored
local staging harness** (`test-results/usop-002a/staging-harness.mjs`, now moved to the
tracked `scripts/usop-002a/staging-harness.mjs`), making five working-tree artifacts when
evidence was counted. Generated `staging-results.json`, `proposed.diff` and the local
`node_modules` were never source changes. In USOP-002B the `0029` migration/journal entry is
removed, the harness is a tracked test file, and the full diff inventory is exactly the
Modified/New lists above (plus the two new test files); no evidence-only file is included in
the proposed source patch.

### 3.1 A1 reconciliation SQL (`scripts/usop-002a/reconcile-a1.sql`)

- `BEGIN; SET LOCAL statement_timeout='15s'; ... COMMIT;`; idempotent; fails closed.
- Targets exact A1 reservation/slot/₹288; `FOR UPDATE`; aborts if any payment/refund row
  (any status), promo redemption, pending extension, non-cancelled status, unexpected
  `final_price` (non-null/non-zero), unexpected expiry, update count ≠ 1, or balance ≠ 0.
- Sets only `final_price=0`, `payment_expires_at=NULL`; status stays `cancelled` so the
  occupancy trigger does not fire and `occupied_slots` stays 0; driver/slot/timestamps/
  `amount_charged`/history unchanged; no deletes.
- Appends one `manual_hold_reconciled` event (actor `operator:usop-002a`, `created_at=now()`,
  observed-before/corrected-after JSON, no PII) only when absent; does not use
  `log_payment_event('hold_expired', …)` or backdate; append-only prevents edits. The
  original manual cancellation remains unlogged by the business path; this event is
  explicitly the reconciliation, not a fabricated historical event. Engineering lead may
  substitute a named operator before approval (edit the file before running).

### 3.2 Target guard and `--file` mode (`scripts/apply-sql.mjs`, `db-target-guard.mjs`)

- `--target=test`: only localhost/loopback or `aws-0-eu-west-1.pooler.supabase.com`;
  production project/host/ref is refused; unknown remote hosts are refused.
- `--target=prod`: requires `--confirm-production` **and** a known production ref/host; the
  operator must type the production host name interactively; `--yes` is refused for
  production. There is no environment-variable shortcut.
- No target on a write → refused before any connection. Wrong/missing/duplicate/unknown
  flags → refused. `--dry` lists only, never connects, and never counts as target-checked.
- `--file <path.sql>` runs a controlled one-off file as one query and does **not** create or
  write `usop_applied_migrations`; on error it rolls back/closes and exits non-zero. The A1
  and rollback files carry explicit transactions. Migration mode still records applied
  migrations and skips re-runs.
- Guard tests: `tests/db-target-guard.test.ts` — 19 cases covering classification, target
  validation, `--yes`/`--confirm-production` rules, parsing, CLI refusal/no-connection, dry
  runs, and one-off dry listing.
- Evidence of CLI refusals is captured in the delivery message; all refusals occur before
  `client.connect()`. No production URL/credentials were used to test; URLs use a
  placeholder password.

## 4. Audit event verification

Verified against production catalog (read-only), migrations/code, and the staging harness:

- **DB constraints:** `payment_events` has only a primary-key constraint (no CHECK/enum on
  `kind`/`actor`); `kind text NOT NULL`, `actor text NOT NULL DEFAULT 'system'`, nullable
  `reservation_id`/`payment_id`/`refund_id`/`user_id`/`amount_paise`/`reason`, `data jsonb`,
  `created_at timestamptz DEFAULT now()`. `manual_hold_reconciled` and
  `operator:usop-002a` are valid text; `amount_paise=NULL`, `user_id=driver`, `data` is a
  JSON object. Grants: authenticated SELECT, service_role INSERT; RLS
  `payment_events_select` allows the driver (`user_id=auth.uid()`) or admin. The repair runs
  as the privileged DB operator and inserts through the same append-only path.
- **Append-only:** trigger `payment_events_no_change` blocks UPDATE/DELETE. Staging test
  confirms both are rejected (`payment_events is append-only`) and the event is unchanged
  afterwards. A mistaken event can only be superseded by another event, never edited.
- **Consumers:** `git grep payment_events` across `src` finds only generated Supabase types
  and the `log_payment_event` RPC type; no UI, API, admin, revenue or transaction query
  reads `payment_events`. Admin transaction/revenue queries use `reservations`, `payments`
  and `refunds`, not `payment_events`. `kind` is typed `string`; no exhaustive switch exists.
  Existing emitted kinds (`cancelled`, `hold_expired`, `order_created`, `payment_captured`,
  `refund_processed`, disputes, etc.) are unaffected. No consumer requires a new enum value
  or displays the new kind; RLS only exposes it to the A1 driver/admin and it contains no
  customer contact/address data.
- **No fabrication:** the event is a distinct kind at actual repair time with truthful actor
  and observed-before/corrected values; no backdated `created_at`, no `hold_expired` event,
  no rewrite of existing events.

## 5. Local staging results (isolated PGlite; not remote staging)

**Not remote:** no USOP-TEST/remote staging database credentials were available (§6). The
only executed staging tests are in an **isolated local PGlite in-memory database**
(`pglite://memory/usop-002a-staging`), no network/DB credentials, synthetic accounts, only
public fixture slot UUIDs and A1 reservation UUID; no production data/customer details
copied. This is **not** validation against the actual test database schema.

- Tracked harness: `scripts/usop-002a/staging-harness.mjs`; evidence:
  `test-results/usop-002a/staging-results.json` (gitignored).
- Reproduce from repo root (PGlite installs under gitignored `scripts/usop-002a/node_modules`;
  no package.json/lockfile change):
  ```bash
  npm install --prefix scripts/usop-002a --no-save --no-package-lock @electric-sql/pglite
  node scripts/usop-002a/staging-harness.mjs
  ```
- **12/12 passed, 0 failed** (target local in-memory):
  1. Reproduce A1 manual status-only cancel: cancelled; expiry still set; final NULL; 0
     events; balance −28800; occupancy 0/open count 0.
  2. Reference `expire_unpaid_reservations()`: expiry null/final 0/balance 0/`hold_expired`
     system event/occupancy 0.
  3. Apply one-off reconcile to manual state: final 0/expiry null/balance 0; one
     `manual_hold_reconciled` event (observed −28800 → corrected 0); events 5→6; second run
     byte-identical, no duplicate event; 12 fixtures remain archived/unavailable; A2/A11/paid
     reservations, A6 hold, lot, notifications, payments, refunds unchanged.
  4. A1 with any payment row: aborts, nothing changed.
  5. Unexpected A1 `final_price=500`: aborts, nothing changed.
  6. A1 absent: no-op, 0 rows/events.
  7. Rollback success (+ extra 13th Test-Bay-like row): 12 canonical restored
     (`archived=false`, `is_available=true`, `status='open'`), A5 canonical, extra/mypalce/
     A1/paid/notifications/payments/refunds/lot untouched; staging public-eligible=12; A6
     stale hold retained.
  8. Old malformed A5 rollback: aborts expected 12/locked 11; no changes; 12 stay archived.
  9. A5 drifted (`is_available=true`): aborts 12/11; no partial changes.
  10. Staging-injected mid-update trigger error: aborts and rolls back all rows; 12 stay
      archived.
  11. Rollback repeated: aborts expected 12/locked 0; stays restored; no double-toggle; no
      reopen notifications.
  12. Audit event immutable: UPDATE and DELETE rejected by append-only trigger; event stays
      byte-identical.

**Harness fidelity limits:** PGlite PG19 WASM vs production PG17; RLS/auth roles and
unrelated triggers (hold cap, bay-hold clear, extension guard, reservation notifications)
omitted; real `apply-sql` transport to a remote DB not exercised. Standard SQL/PLpgSQL is
compatible, but remote USOP-TEST execution remains necessary.

**Regression tests:** `tests/db-target-guard.test.ts` (19) and
`tests/usop-002a-remediation.test.ts` (9) run under Vitest; full suite and results are
reported in the delivery message. Existing DB-backed suites remain skipped because no
remote test database is configured (§6).

## 6. Remote staging access — BLOCKED (founder configuration required)

Per USOP-002B task 3, remote staging access was checked read-only and **no authorized
USOP-TEST database access is available**:

- `TEST_DB_HOST` is unset; there is no test `DATABASE_URL`/`USOP_TEST_DATABASE_URL` or test
  `PG*` connection in the environment. `.env.test` contains only the test project's
  **anon/publishable** client keys; it has no DB password or service-role key. The local
  `.env.local` `DATABASE_URL` points at **production** and must never be used for staging.
- The test client URL (`cfdyvvwluewfpxenflzb.supabase.co`) does not grant data access:
  read-only REST `GET /rest/v1/slots` returns `401` / `42501` permission denied for `slots`;
  its PostgREST OpenAPI root returns `401`. The local service key is invalid for that
  project. No remote rows, schema, migrations or functions could be verified; no remote
  writes were attempted.
- Consequently **tasks 4 and 5 are blocked**: synthetic-fixture validation against the
  actual test database schema was **not** performed, and the 8 skipped DB-backed suites
  could not be run. The local PGlite harness exercises the repair with A1 present (and
  reproduces the bug), but it is not a substitute for the actual test schema.

**What the founder must configure (do not send credentials in chat):**

1. Confirm which project is the authorized **USOP-TEST** database, and its Postgres pooler
   host/ref (docs expect `aws-0-eu-west-1.pooler.supabase.com`; the guard currently allows
   only `localhost`/loopback or that test pooler host for `--target=test`). If USOP-TEST uses
   a different host, update the allowlist deliberately in a reviewed change — never add a
   production host or weaken the production rules.
2. Store a **test-only** Postgres connection string (pooler user `postgres.<test-ref>`,
   URL-encoded password) in the local untracked environment or the agreed CI secret store,
   e.g. `TEST_DB_HOST=aws-0-eu-west-1.pooler.supabase.com` plus a test `DATABASE_URL` (the
   existing `seed-test.mjs`/`docs/OPERATIONS.md` convention), or an equivalent
   `USOP_TEST_DATABASE_URL` that the test runner reads. Never copy production credentials or
   production data into staging.
3. Confirm migrations through `0028_reminder_sent_at` (and the base schema) are applied on
   USOP-TEST, and that the test database role can create temporary synthetic fixtures and
   run the DB test suites (`PGHOST`/`PGUSER`/`PGPASSWORD`/`PGDATABASE` or test
   `DATABASE_URL`).
4. Once configured, run the remote validation **only** with `--target=test` (no production):
   - insert synthetic A1/A2/A11/paid/fixture rows in a transaction (or approved test fixture
     setup), assert A1 exists and starts in the reproduced inconsistent state before the
     repair — the test must fail if A1 is absent, not pass by no-op;
   - run `node scripts/apply-sql.mjs --target=test --file scripts/usop-002a/reconcile-a1.sql`;
     verify A1 fields, balance 0, one `manual_hold_reconciled` event, idempotent second run;
   - run rollback success/failure scenarios in the test database (or via the local harness
     plus remote schema check) and the 8 DB-backed suites;
   - record remote staging evidence (host/ref redacted, test names, exit codes).
5. Confirm a test-project backup/restore is not required for synthetic fixtures; production
   backup/PITR remains a separate gate (§7).

**No remote staging evidence is claimed.** Stop here for remote execution; do not proceed
to production until the founder configures this and the engineering lead approves.

## 7. Backup, recovery and environment separation

- **Production target (read-only):** `kfldtjrgceagdpuienfw` /
  `aws-0-ap-south-1.pooler.supabase.com`; no writes in USOP-002B.
- **Local hazard:** `.env.local` `DATABASE_URL` is production while client URLs point at the
  test project; `apply-sql.mjs` now guards the target, but operators must still set/confirm
  the intended URL. Do not use the mixed local env for staging.
- **Backup evidence:** platform stats since `2026-10-28T11:11:20Z` show 59
  `pg_backup_start`/`pg_backup_stop` base-backup calls and 60 executions of the `pg_dump`
  header statement (plus one dump-complete statement). This shows routine backup activity,
  **not** a verified pre-change snapshot or restore. No backup/export artifact or backup
  table exists in the workspace/DB; no restore was attempted; no staging backup exists.
- **Required before production:** engineering lead confirms a specific latest
  backup/PITR restore point (timestamp/reference) or takes an export, and records it. Local
  PGlite is ephemeral and needs no backup.

## 8. Production execution procedure (after approval + remote staging/waiver + backup)

Not executed. No deploy, commit or migration.

1. Engineering lead approves the complete diff, the one-off approach, the audit event
   kind/actor, and the remote staging evidence (or written waiver); backup/PITR reference
   confirmed.
2. Confirm production target/URL explicitly; take/verify backup. Do not rely on the mixed
   local `.env.local` default.
3. Apply A1 reconciliation with the guard (production requires interactive host typing; no
   `--yes`):
   ```bash
   node scripts/apply-sql.mjs --target=prod --confirm-production --file scripts/usop-002a/reconcile-a1.sql
   ```
   The file is one transaction; any failure aborts and leaves nothing changed. It is not
   recorded in `usop_applied_migrations`.
4. Read-only verification: A1 `final_price=0`, `payment_expires_at=NULL`, balance 0;
   exactly one `manual_hold_reconciled` event; 12/12 fixtures still archived/unavailable;
   `mypalce` pending; A2/A11/paid reservations, payments=0, refunds=0 unchanged; lot
   occupied 0; `/park` still 0 after the 60s cache; no migration 0029 recorded.
5. **Rollback is not planned or authorized.** If ever approved, use the same guarded one-off
   path with `--file scripts/usop-002a/rollback-test-bays.sql`; it restores listings only
   (`archived=false`, `is_available=true`), leaves A1 cancelled and fails closed on any
   row-count mismatch.
6. Do not deploy any code for this data operation.

## 9. Remaining blockers and launch gates

- **Remote staging validation not performed** (no authorized USOP-TEST DB credentials);
  tasks 4/5 blocked; actual test schema/functions/triggers and the 8 DB suites not run.
- **No specific pre-change backup/PITR confirmation**; restore not tested.
- **Audit event kind/actor approval** outstanding; append-only means it cannot be edited later.
- **One-off vs migration decision** needs engineering acceptance (this proposal converts it).
- **A1 `amount_charged=288`** (and A2/A11 230) remains a pre-existing reporting anomaly; not
  changed. **A6 stale expired hold** remains; harmless while archived/expired.
- **Launch gates unchanged:** `/park` empty UX is blank; no active admin; `mypalce` pending;
  owner documents empty; fixture owner account/test residue remain.
- **PGlite harness** is tracked and reproducible, but PGlite is not a repo dependency; install
  step is manual (no package/lockfile change). CI runs the guard/SQL invariant tests; the
  deep DB harness is a local pre-production regression tool.

**Recommendation:** local isolated validation is **GO** (12/12 staging checks; 19 guard
tests; 9 SQL invariant tests). **Production execution is NO-GO** until the founder configures
authorized USOP-TEST access and engineering lead approves the full diff, remote staging
validation (or waiver), backup/PITR reference, and the audit event actor. No production
writes, rollback, commits, pushes, merges or deployments have been performed.
