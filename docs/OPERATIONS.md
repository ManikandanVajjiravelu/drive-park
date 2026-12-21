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
   via `node scripts/apply-sql.mjs` (never paste statements into a dashboard). The migration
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
