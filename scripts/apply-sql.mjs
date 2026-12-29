// Applies Usop's SQL migrations, or one explicitly named one-off SQL file, to a database.
//   1) Migrations: supabase/migrations/*.sql first, then drizzle/migrations/*.sql, in order.
//      Already-applied files are remembered in public.usop_applied_migrations and skipped.
//   2) One-off: --file <path.sql> runs exactly that file and does NOT record it as a
//      migration. Used for the USOP-002A/002B controlled remediation and rollback files.
//
// TARGET SAFETY (see scripts/db-target-guard.mjs):
//   Writes require an explicit target. There is no environment-variable shortcut.
//   - Test/local:  --target=test   (localhost or aws-0-eu-west-1.pooler.supabase.com only)
//   - Production:  --target=prod --confirm-production  (known production project/host only;
//                  operator must type the production host name; --yes is refused)
//   --dry never connects and never authorizes a write; it only lists what would run.
//
// Usage (PowerShell, from the project folder; never paste the URL into chat/files):
//   $env:DATABASE_URL = "postgresql://postgres.<ref>:<URL-encoded password>@<pooler host>:5432/postgres"
//   node scripts/apply-sql.mjs --dry
//   node scripts/apply-sql.mjs --target=test
//   node scripts/apply-sql.mjs --target=test --file scripts/usop-002a/reconcile-a1.sql
//   node scripts/apply-sql.mjs --target=test --file scripts/usop-002a/rollback-test-bays.sql
//   node scripts/apply-sql.mjs --target=test --yes          # localhost/test only; still explicit
//   node scripts/apply-sql.mjs --target=prod --confirm-production --file scripts/usop-002a/reconcile-a1.sql
//
// --yes skips the host-typing prompt for non-production runs only. Production always
// requires --target=prod + --confirm-production + typing the host name interactively.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline/promises";
import pg from "pg";
import {
  LOCAL_HOSTS,
  describeDatabaseUrl,
  normalizeHost,
  parseApplyArgs,
  validateApplyTarget,
} from "./db-target-guard.mjs";

const parsedArgs = parseApplyArgs(process.argv.slice(2));
if (!parsedArgs.ok) {
  console.error(parsedArgs.error);
  process.exit(1);
}
const options = parsedArgs.options;

const url = process.env.DATABASE_URL;
if (!url) {
  console.error(
    "Set DATABASE_URL first (the Supabase connection string, with the password filled in).",
  );
  process.exit(1);
}

const dbInfo = describeDatabaseUrl(url);
if (!dbInfo.ok) {
  console.error(dbInfo.error);
  process.exit(1);
}
const host = dbInfo.host;

if (options.file && !existsSync(options.file)) {
  console.error(`One-off SQL file not found: ${options.file}`);
  process.exit(1);
}

if (options.dry) {
  console.log(`Target database host: ${host}`);
  console.log("Dry run only: no database connection, no target guard enforced, nothing changed.");
  if (options.file) {
    console.log(`One-off SQL file (not recorded as a migration): ${options.file}`);
  } else {
    const dryFiles = [
      ...readdirSync("supabase/migrations")
        .filter((f) => f.endsWith(".sql"))
        .sort()
        .map((f) => join("supabase/migrations", f)),
      ...readdirSync("drizzle/migrations")
        .filter((f) => f.endsWith(".sql"))
        .sort()
        .map((f) => join("drizzle/migrations", f)),
    ];
    console.log(`${dryFiles.length} migration files in order:`);
    dryFiles.forEach((f, i) => console.log(`  ${String(i + 1).padStart(2)}. ${f}`));
  }
  process.exit(0);
}

// Guard BEFORE any connection or write. Production additionally needs interactive typing;
// --yes is rejected for production by the guard.
const targetCheck = validateApplyTarget({
  databaseUrl: url,
  target: options.target,
  confirmProduction: options.confirmProduction,
  yes: options.yes,
});
if (!targetCheck.ok) {
  console.error(`Refusing to run.\n${targetCheck.message}`);
  process.exit(1);
}

let files = [];
if (!options.file) {
  files = [
    ...readdirSync("supabase/migrations")
      .filter((f) => f.endsWith(".sql"))
      .sort()
      .map((f) => join("supabase/migrations", f)),
    ...readdirSync("drizzle/migrations")
      .filter((f) => f.endsWith(".sql"))
      .sort()
      .map((f) => join("drizzle/migrations", f)),
  ];
}

console.log(`Target database host: ${host}`);
console.log(
  `Target mode: ${targetCheck.kind}${options.file ? " (one-off file)" : " (migrations)"}`,
);
if (options.file) {
  console.log(`One-off SQL file (not recorded in usop_applied_migrations): ${options.file}`);
} else {
  console.log(`${files.length} migration files in order:`);
  files.forEach((f, i) => console.log(`  ${String(i + 1).padStart(2)}. ${f}`));
}

if (targetCheck.kind === "production") {
  // Guard has already refused --yes for production. Always require a human to type the host.
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const answer = await rl.question(
    `\nPRODUCTION write (${options.file ? "one-off file" : "migrations"}). Type the production host name (${host}) to continue: `,
  );
  rl.close();
  if (normalizeHost(answer) !== host) {
    console.log("Host name did not match. Nothing was changed.");
    process.exit(1);
  }
} else if (!options.yes) {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const answer = await rl.question(
    `\nThis changes the database above. Type its host name (${host}) to continue: `,
  );
  rl.close();
  if (normalizeHost(answer) !== host) {
    console.log("Host name did not match. Nothing was changed.");
    process.exit(1);
  }
}

const local = LOCAL_HOSTS.includes(host);
const client = new pg.Client({
  connectionString: url,
  ssl: local ? false : { rejectUnauthorized: false },
});
await client.connect();

if (options.file) {
  // Controlled one-off: run the file as one query, do not record it in
  // usop_applied_migrations. The USOP-002A/002B files carry their own BEGIN/COMMIT and
  // fail closed; on any error we roll back/close and exit non-zero.
  try {
    await client.query(readFileSync(options.file, "utf8"));
    console.log(`ok    ${options.file} (one-off; no migration record written)`);
  } catch (e) {
    try {
      await client.query("ROLLBACK");
    } catch {
      // The transaction may already be aborted/closed; ending the connection rolls back.
    }
    console.error(
      `FAIL  ${options.file}\n      ${e.message}${e.position ? ` (character ${e.position})` : ""}`,
    );
    await client.end();
    process.exit(1);
  }
  await client.end();
  console.log("\nOne-off SQL applied.");
  process.exit(0);
}

await client.query(
  `CREATE TABLE IF NOT EXISTS public.usop_applied_migrations (file text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())`,
);
const done = new Set(
  (await client.query("SELECT file FROM public.usop_applied_migrations")).rows.map((r) => r.file),
);

if (done.size === 0) {
  const existing = await client.query("SELECT to_regclass('public.slots') AS t");
  if (existing.rows[0].t && !options.force) {
    console.error(
      "public.slots already exists but no migrations are recorded: this is not a fresh project. Stopping.",
    );
    console.error("Use a new empty Supabase project (or pass --force if you are sure).");
    await client.end();
    process.exit(1);
  }
}

for (const f of files) {
  if (done.has(f)) {
    console.log(`skip  ${f}`);
    continue;
  }
  try {
    // One multi-statement query = one implicit transaction: a failing file changes nothing.
    await client.query(readFileSync(f, "utf8"));
    await client.query("INSERT INTO public.usop_applied_migrations (file) VALUES ($1)", [f]);
    console.log(`ok    ${f}`);
  } catch (e) {
    console.error(
      `FAIL  ${f}\n      ${e.message}${e.position ? ` (character ${e.position})` : ""}`,
    );
    await client.end();
    process.exit(1);
  }
}
await client.end();
console.log("\nAll migrations applied.");
