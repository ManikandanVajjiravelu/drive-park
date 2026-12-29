import { spawnSync } from "node:child_process";
import { beforeEach, describe, expect, it } from "vitest";

type TargetCheck =
  | { ok: true; host: string; kind: string }
  | { ok: false; code: string; message: string };

type DbInfo =
  | {
      ok: true;
      host: string;
      username: string;
      kind: string;
      productionRef: string | null;
      productionHost: boolean;
    }
  | { ok: false; error: string };

type ApplyOptions = {
  dry: boolean;
  yes: boolean;
  force: boolean;
  target: string | null;
  confirmProduction: boolean;
  file: string | null;
};

type GuardHelpers = {
  PRODUCTION_REFS: readonly string[];
  PRODUCTION_HOSTS: readonly string[];
  ALLOWED_TEST_HOSTS: readonly string[];
  LOCAL_HOSTS: readonly string[];
  normalizeHost: (value: unknown) => string;
  describeDatabaseUrl: (url: string) => DbInfo;
  validateApplyTarget: (input?: {
    databaseUrl?: string | null;
    target?: string | null;
    confirmProduction?: boolean;
    yes?: boolean;
  }) => TargetCheck;
  parseApplyArgs: (
    argv?: readonly string[],
  ) => { ok: true; options: ApplyOptions } | { ok: false; error: string };
};

const PROD_REF = "kfldtjrgceagdpuienfw";
const PROD_POOLER = "aws-0-ap-south-1.pooler.supabase.com";
const TEST_POOLER = "aws-0-eu-west-1.pooler.supabase.com";
const UNKNOWN_HOST = "db.example.invalid";
const PROD_USER = `postgres.${PROD_REF}`;
const TEST_USER = "postgres.usoptestref";

// Built from parts so this tracked test file never contains a literal postgres URL.
const PG_SCHEME = "postgres" + "ql://";
const urlFor = ({
  host = PROD_POOLER,
  user = PROD_USER,
  password = "YOUR_PASSWORD",
}: { host?: string; user?: string; password?: string } = {}) =>
  ["postgres", "ql://", user, ":", password, "@", host, ":5432/postgres"].join("");

const PROD_URL = urlFor();
const TEST_URL = urlFor({ host: TEST_POOLER, user: TEST_USER });
const LOCAL_URL = urlFor({ host: "localhost", user: "postgres" });

let guard: GuardHelpers;

beforeEach(async () => {
  // The .mjs has no TypeScript declarations; a dynamic specifier keeps typecheck quiet
  // while still loading the real exported helpers at runtime.
  guard = (await import("../scripts/db-target-guard.mjs" as string)) as GuardHelpers;
});

function runCli(args: string[], databaseUrl: string) {
  return spawnSync(process.execPath, ["scripts/apply-sql.mjs", ...args], {
    cwd: process.cwd(),
    env: { ...process.env, DATABASE_URL: databaseUrl },
    encoding: "utf8",
    timeout: 15_000,
  });
}

describe("database URL classification", () => {
  it("classifies the production pooler host and production ref as production", () => {
    expect(guard.describeDatabaseUrl(PROD_URL)).toMatchObject({
      ok: true,
      host: PROD_POOLER,
      kind: "production",
      productionRef: PROD_REF,
      productionHost: true,
    });
    expect(
      guard.describeDatabaseUrl(urlFor({ host: `db.${PROD_REF}.supabase.co`, user: "postgres" })),
    ).toMatchObject({ ok: true, kind: "production", productionRef: PROD_REF });
    // A test-region host carrying the production ref in its username is still production.
    expect(guard.describeDatabaseUrl(urlFor({ host: TEST_POOLER, user: PROD_USER }))).toMatchObject(
      { ok: true, kind: "production", productionRef: PROD_REF },
    );
  });

  it("classifies the allowed USOP-TEST pooler host as test", () => {
    expect(guard.describeDatabaseUrl(TEST_URL)).toMatchObject({
      ok: true,
      host: TEST_POOLER,
      kind: "test",
    });
  });

  it("classifies localhost/loopback as local and other hosts as unknown", () => {
    expect(guard.describeDatabaseUrl(LOCAL_URL)).toMatchObject({ ok: true, kind: "local" });
    expect(
      guard.describeDatabaseUrl(urlFor({ host: "127.0.0.1", user: "postgres" })),
    ).toMatchObject({
      ok: true,
      kind: "local",
    });
    expect(
      guard.describeDatabaseUrl(urlFor({ host: UNKNOWN_HOST, user: "postgres" })),
    ).toMatchObject({
      ok: true,
      kind: "unknown",
    });
  });

  it("rejects malformed and non-Postgres URLs without echoing them", () => {
    expect(guard.describeDatabaseUrl("")).toMatchObject({ ok: false });
    expect(guard.describeDatabaseUrl("not a url")).toMatchObject({ ok: false });
    expect(guard.describeDatabaseUrl("https://example.com/db")).toMatchObject({ ok: false });
    const info = guard.describeDatabaseUrl(urlFor());
    expect(info.ok).toBe(true);
    expect(JSON.stringify(info)).not.toContain("YOUR_PASSWORD");
  });
});

describe("explicit write-target validation", () => {
  it("requires an explicit target for every write, even localhost", () => {
    for (const databaseUrl of [PROD_URL, TEST_URL, LOCAL_URL]) {
      const result = guard.validateApplyTarget({ databaseUrl });
      expect(result).toMatchObject({ ok: false, code: "target_required" });
      const withConfirm = guard.validateApplyTarget({
        databaseUrl,
        target: "prod",
        confirmProduction: true,
      });
      // localhost/test are not production, so they cannot be used as prod.
      if (databaseUrl !== PROD_URL) {
        expect(withConfirm).toMatchObject({ ok: false });
      }
    }
  });

  it("refuses target=test when DATABASE_URL resolves to production", () => {
    expect(guard.validateApplyTarget({ databaseUrl: PROD_URL, target: "test" })).toMatchObject({
      ok: false,
      code: "test_target_is_production",
    });
  });

  it("refuses production writes without --confirm-production", () => {
    expect(guard.validateApplyTarget({ databaseUrl: PROD_URL, target: "prod" })).toMatchObject({
      ok: false,
      code: "production_confirm_required",
    });
  });

  it("refuses --yes for production even with target=prod and --confirm-production", () => {
    expect(
      guard.validateApplyTarget({
        databaseUrl: PROD_URL,
        target: "prod",
        confirmProduction: true,
        yes: true,
      }),
    ).toMatchObject({ ok: false, code: "production_yes_refused" });
  });

  it("allows production only with target=prod + --confirm-production and no --yes", () => {
    expect(
      guard.validateApplyTarget({
        databaseUrl: PROD_URL,
        target: "prod",
        confirmProduction: true,
        yes: false,
      }),
    ).toMatchObject({ ok: true, kind: "production", host: PROD_POOLER });
  });

  it("allows test/local writes only for test/local hosts with target=test", () => {
    expect(guard.validateApplyTarget({ databaseUrl: TEST_URL, target: "test" })).toMatchObject({
      ok: true,
      kind: "test",
    });
    expect(guard.validateApplyTarget({ databaseUrl: LOCAL_URL, target: "test" })).toMatchObject({
      ok: true,
      kind: "local",
    });
    expect(
      guard.validateApplyTarget({
        databaseUrl: urlFor({ host: UNKNOWN_HOST, user: "postgres" }),
        target: "test",
      }),
    ).toMatchObject({ ok: false, code: "test_target_not_allowed" });
  });

  it("rejects --confirm-production with target=test and prod target on a test host", () => {
    expect(
      guard.validateApplyTarget({
        databaseUrl: TEST_URL,
        target: "test",
        confirmProduction: true,
      }),
    ).toMatchObject({ ok: false, code: "confirm_without_prod" });
    expect(
      guard.validateApplyTarget({
        databaseUrl: TEST_URL,
        target: "prod",
        confirmProduction: true,
      }),
    ).toMatchObject({ ok: false, code: "prod_target_mismatch" });
    expect(
      guard.validateApplyTarget({
        databaseUrl: LOCAL_URL,
        target: "prod",
        confirmProduction: true,
      }),
    ).toMatchObject({ ok: false, code: "prod_target_mismatch" });
  });
});

describe("apply-sql argument parsing", () => {
  it("parses supported flags and rejects typos/duplicates", () => {
    const parsed = guard.parseApplyArgs([
      "--target=test",
      "--file=scripts/usop-002a/reconcile-a1.sql",
      "--dry",
    ]);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.options).toMatchObject({
        target: "test",
        file: "scripts/usop-002a/reconcile-a1.sql",
        dry: true,
        yes: false,
        confirmProduction: false,
      });
    }
    expect(guard.parseApplyArgs(["--target", "prod", "--confirm-production"]).ok).toBe(true);
    expect(guard.parseApplyArgs(["--target=prodd"]).ok).toBe(false);
    expect(guard.parseApplyArgs(["--target=test", "--target=prod"]).ok).toBe(false);
    expect(guard.parseApplyArgs(["--unknown"]).ok).toBe(false);
    expect(guard.parseApplyArgs(["--file"]).ok).toBe(false);
    expect(guard.parseApplyArgs(["--file", "x.txt"]).ok).toBe(false);
    expect(guard.parseApplyArgs(["--file", "x.sql", "--force"]).ok).toBe(false);
    expect(guard.parseApplyArgs(["--confirm-production"]).ok).toBe(false);
    expect(guard.parseApplyArgs(["--target=test", "--confirm-production"]).ok).toBe(false);
  });
});

describe("apply-sql CLI refuses unsafe writes before connecting", () => {
  it("refuses production URL without an explicit target", () => {
    const r = runCli([], PROD_URL);
    expect(r.status).toBe(1);
    expect(r.stderr).toContain("--target=test or --target=prod");
    expect(r.stdout).not.toContain("Target database host");
  });

  it("refuses --target=test with a production URL", () => {
    const r = runCli(["--target=test"], PROD_URL);
    expect(r.status).toBe(1);
    expect(r.stderr).toContain("resolves to the production project/host");
    expect(r.stdout).not.toContain("Target database host");
  });

  it("refuses --target=test --file against a production URL", () => {
    const r = runCli(["--target=test", "--file", "scripts/usop-002a/reconcile-a1.sql"], PROD_URL);
    expect(r.status).toBe(1);
    expect(r.stderr).toContain("production");
    expect(r.stdout).not.toContain("Target database host");
  });

  it("refuses production without --confirm-production", () => {
    const r = runCli(["--target=prod"], PROD_URL);
    expect(r.status).toBe(1);
    expect(r.stderr).toContain("--confirm-production");
  });

  it("refuses production with --yes even when target and confirmation are present", () => {
    const r = runCli(["--target=prod", "--confirm-production", "--yes"], PROD_URL);
    expect(r.status).toBe(1);
    expect(r.stderr).toContain("--yes is not accepted for production");
  });

  it("allows --dry without a target and never connects", () => {
    const r = runCli(["--dry"], PROD_URL);
    expect(r.status).toBe(0);
    expect(r.stdout).toContain("Dry run only");
    expect(r.stdout).toContain(`Target database host: ${PROD_POOLER}`);
    expect(r.stdout).toContain("0028_reminder_sent_at.sql");
    expect(r.stdout).not.toContain("reconcile-a1.sql");
  });

  it("allows --dry --file without a target and lists the one-off file", () => {
    const r = runCli(["--dry", "--file", "scripts/usop-002a/reconcile-a1.sql"], PROD_URL);
    expect(r.status).toBe(0);
    expect(r.stdout).toContain("One-off SQL file");
    expect(r.stdout).toContain("scripts/usop-002a/reconcile-a1.sql");
    expect(r.stdout).toContain("not recorded as a migration");
  });
});
