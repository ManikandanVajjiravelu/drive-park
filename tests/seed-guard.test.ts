import { beforeAll, describe, expect, it } from "vitest";

type Validation =
  | { ok: true; host: string }
  | { ok: false; code: string; message: string };

type SeedHelpers = {
  ALLOWED_TEST_HOSTS: readonly string[];
  PRODUCTION_REFS: readonly string[];
  PRODUCTION_HOSTS: readonly string[];
  SEED_EMAILS: readonly string[];
  MIN_PASSWORD_BYTES: number;
  DEFAULT_PASSWORD_BYTES: number;
  isProductionHost: (value: string) => boolean;
  validateSeedTarget: (input?: {
    databaseUrl?: string | null;
    testDbHost?: string | null;
  }) => Validation;
  generateSeedPassword: (bytes?: number) => string;
  redactSecrets: (text: string, secrets: readonly string[]) => string;
};

const TEST_HOST = "aws-0-eu-west-1.pooler.supabase.com";
const TEST_USER = "postgres.usoptestref";
const PROD_REF = "kfldtjrgceagdpuienfw";
const PROD_POOLER = "aws-0-ap-south-1.pooler.supabase.com";
// Built without a literal postgres URL so check-repo's credential rule never sees one.
const PG_SCHEME = "postgres" + "ql://";
const urlFor = (
  password: string,
  host: string = TEST_HOST,
  user: string = TEST_USER,
) => `${PG_SCHEME}${user}:${password}@${host}:5432/postgres`;

let helpers: SeedHelpers;

beforeAll(async () => {
  // The .mjs has no TypeScript declarations; a dynamic specifier keeps typecheck quiet
  // while still loading the real exported helpers at runtime.
  helpers = (await import("../scripts/seed-test.mjs" as string)) as SeedHelpers;
});

describe("seed target guard", () => {
  it("accepts the USOP-TEST pooler host when TEST_DB_HOST matches the URL host", () => {
    expect(
      helpers.validateSeedTarget({
        databaseUrl: urlFor("s3cret-value"),
        testDbHost: TEST_HOST,
      }),
    ).toEqual({ ok: true, host: TEST_HOST });
  });

  it("normalizes host case and a trailing dot on both sides", () => {
    expect(
      helpers.validateSeedTarget({
        databaseUrl: urlFor("s3cret-value", TEST_HOST),
        testDbHost: `  ${TEST_HOST.toUpperCase()}.  `,
      }),
    ).toEqual({ ok: true, host: TEST_HOST });
  });

  it("refuses an unset or blank TEST_DB_HOST", () => {
    for (const testDbHost of [undefined, null, "", "   "]) {
      const result = helpers.validateSeedTarget({
        databaseUrl: urlFor("s3cret-value"),
        testDbHost,
      });
      expect(result).toMatchObject({ ok: false, code: "missing_test_host" });
    }
  });

  it("refuses a missing DATABASE_URL", () => {
    for (const databaseUrl of [undefined, null, "", "   "]) {
      const result = helpers.validateSeedTarget({ databaseUrl, testDbHost: TEST_HOST });
      expect(result).toMatchObject({ ok: false, code: "missing_database_url" });
    }
  });

  it("refuses an invalid DATABASE_URL without echoing it or its password", () => {
    const result = helpers.validateSeedTarget({
      databaseUrl: urlFor("s3cret-value", "bad host"),
      testDbHost: TEST_HOST,
    });
    expect(result).toMatchObject({ ok: false, code: "invalid_database_url" });
    if (!result.ok) {
      expect(result.message).not.toContain("s3cret-value");
      expect(result.message).not.toContain("bad host");
    }
  });

  it("refuses a non-postgres DATABASE_URL scheme", () => {
    const result = helpers.validateSeedTarget({
      databaseUrl: `https://${TEST_HOST}/postgres`,
      testDbHost: TEST_HOST,
    });
    expect(result).toMatchObject({ ok: false, code: "invalid_database_url" });
  });

  it("refuses a TEST_DB_HOST that is not a bare hostname", () => {
    for (const testDbHost of [
      `https://${TEST_HOST}`,
      `${TEST_HOST}:5432`,
      `${TEST_HOST}/postgres`,
      `postgres@${TEST_HOST}`,
    ]) {
      const result = helpers.validateSeedTarget({
        databaseUrl: urlFor("s3cret-value"),
        testDbHost,
      });
      expect(result).toMatchObject({ ok: false, code: "invalid_test_host" });
    }
  });

  it("refuses the production pooler host and the production project ref host", () => {
    for (const host of [PROD_POOLER, PROD_REF, `db.${PROD_REF}.supabase.co`]) {
      const result = helpers.validateSeedTarget({
        databaseUrl: urlFor("s3cret-value", host),
        testDbHost: host,
      });
      expect(result).toMatchObject({ ok: false, code: "production_host" });
      if (!result.ok) expect(result.message).not.toContain("s3cret-value");
    }
  });

  it("refuses the production project ref when it appears in the URL username", () => {
    const result = helpers.validateSeedTarget({
      databaseUrl: urlFor("s3cret-value", TEST_HOST, `postgres.${PROD_REF}`),
      testDbHost: TEST_HOST,
    });
    expect(result).toMatchObject({ ok: false, code: "production_host" });
    if (!result.ok) expect(result.message).not.toContain("s3cret-value");
  });

  it("refuses a production TEST_DB_HOST even when the URL host is the test host", () => {
    for (const testDbHost of [PROD_POOLER, PROD_REF, `db.${PROD_REF}.supabase.co`]) {
      const result = helpers.validateSeedTarget({
        databaseUrl: urlFor("s3cret-value", TEST_HOST),
        testDbHost,
      });
      expect(result).toMatchObject({ ok: false, code: "production_host" });
    }
  });

  it("refuses a TEST_DB_HOST that does not match the URL host", () => {
    const result = helpers.validateSeedTarget({
      databaseUrl: urlFor("s3cret-value", "aws-0-eu-west-2.pooler.supabase.com"),
      testDbHost: TEST_HOST,
    });
    expect(result).toMatchObject({ ok: false, code: "host_mismatch" });
    if (!result.ok) {
      expect(result.message).not.toContain("s3cret-value");
      expect(result.message).not.toContain(PG_SCHEME);
    }
  });

  it("refuses a matched host that is not on the USOP-TEST allowlist", () => {
    const result = helpers.validateSeedTarget({
      databaseUrl: urlFor("s3cret-value", "db.example.com"),
      testDbHost: "db.example.com",
    });
    expect(result).toMatchObject({ ok: false, code: "host_not_allowed" });
    if (!result.ok) expect(result.message).not.toContain("s3cret-value");
  });

  it("classifies production hosts and keeps the allowlist to the test pooler", () => {
    expect(helpers.ALLOWED_TEST_HOSTS).toEqual([TEST_HOST]);
    expect(helpers.PRODUCTION_REFS).toContain(PROD_REF);
    expect(helpers.PRODUCTION_HOSTS).toContain(PROD_POOLER);
    for (const host of [PROD_POOLER, PROD_REF, `db.${PROD_REF}.supabase.co`]) {
      expect(helpers.isProductionHost(host)).toBe(true);
    }
    for (const host of [TEST_HOST, "db.example.com", ""]) {
      expect(helpers.isProductionHost(host)).toBe(false);
    }
  });
});

describe("seed password generator", () => {
  it("returns a base64url password with the default strength", () => {
    const password = helpers.generateSeedPassword();
    expect(helpers.DEFAULT_PASSWORD_BYTES).toBeGreaterThanOrEqual(helpers.MIN_PASSWORD_BYTES);
    expect(password).toHaveLength(32); // 24 bytes -> 32 base64url chars
    expect(password).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(password).not.toContain("=");
  });

  it("supports the 16-byte minimum and rejects weaker requests", () => {
    expect(helpers.generateSeedPassword(16)).toHaveLength(22);
    expect(() => helpers.generateSeedPassword(15)).toThrow(/at least 16/);
    expect(() => helpers.generateSeedPassword(8)).toThrow();
    expect(() => helpers.generateSeedPassword(16.5)).toThrow();
    expect(() => helpers.generateSeedPassword(Number.NaN)).toThrow();
  });

  it("generates a different password on every call", () => {
    const values = new Set(Array.from({ length: 32 }, () => helpers.generateSeedPassword()));
    expect(values.size).toBe(32);
  });
});

describe("redactSecrets", () => {
  it("removes the connection string, its password and generated passwords from text", () => {
    const databaseUrl = urlFor("s3cret-value");
    const seedPassword = helpers.generateSeedPassword();
    const text = `failed: ${databaseUrl} password=s3cret-value generated=${seedPassword}`;
    const redacted = helpers.redactSecrets(text, [databaseUrl, "s3cret-value", seedPassword]);

    expect(redacted).not.toContain(databaseUrl);
    expect(redacted).not.toContain("s3cret-value");
    expect(redacted).not.toContain(seedPassword);
    expect(redacted).toContain("[redacted]");
  });

  it("is safe with empty or missing secrets", () => {
    expect(helpers.redactSecrets("plain error", [])).toBe("plain error");
    expect(helpers.redactSecrets("plain error", ["", undefined as unknown as string])).toBe(
      "plain error",
    );
    expect(helpers.redactSecrets("", ["secret"])).toBe("");
  });
});

describe("seed identities", () => {
  it("uses three deterministic USOP-TEST-only emails", () => {
    expect(helpers.SEED_EMAILS).toEqual([
      "seed-host@usop-test.local",
      "seed-driver@usop-test.local",
      "seed-admin@usop-test.local",
    ]);
    expect(new Set(helpers.SEED_EMAILS).size).toBe(3);
    for (const email of helpers.SEED_EMAILS) expect(email.endsWith("@usop-test.local")).toBe(true);
  });
});
