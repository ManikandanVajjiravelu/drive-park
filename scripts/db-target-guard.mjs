// Explicit database-target safety guard for scripts/apply-sql.mjs.
//
// Purpose: stop an accidental production write when a local environment (for example
// .env.local) points DATABASE_URL at usop-prod. Writes must name a target explicitly:
//   --target=test                         localhost or the allowed USOP-TEST pooler host
//   --target=prod --confirm-production    known production project/host, plus interactive
//                                         host typing (--yes is refused for production)
//
// There is deliberately no environment-variable shortcut for production. A dry run
// (--dry) never connects and does not need a target; it must never be used to claim a
// write was target-checked. Pure helpers are exported for tests so the guard can be
// regression-tested without any database connection.

export const PRODUCTION_REFS = ["kfldtjrgceagdpuienfw"];
export const PRODUCTION_HOSTS = ["aws-0-ap-south-1.pooler.supabase.com"];
export const ALLOWED_TEST_HOSTS = ["aws-0-eu-west-1.pooler.supabase.com"];
export const LOCAL_HOSTS = ["localhost", "127.0.0.1", "::1", "[::1]"];

export function normalizeHost(value) {
  return String(value ?? "")
    .trim()
    .toLowerCase()
    .replace(/\.$/, "");
}

/**
 * Classify a DATABASE_URL without connecting or printing it.
 * Returns { ok, host, username, kind } where kind is production | test | local | unknown,
 * or { ok: false, error } for a malformed/non-Postgres URL. The raw URL is never returned.
 */
export function describeDatabaseUrl(databaseUrl) {
  if (typeof databaseUrl !== "string" || databaseUrl.trim() === "") {
    return { ok: false, error: "DATABASE_URL is not set." };
  }
  let parsed;
  try {
    parsed = new URL(databaseUrl.trim());
  } catch {
    return {
      ok: false,
      error:
        "DATABASE_URL is not a valid URL. If your password has special characters (@ # / ? %), URL-encode them.",
    };
  }
  if (parsed.protocol !== "postgres:" && parsed.protocol !== "postgresql:") {
    return { ok: false, error: "DATABASE_URL must be a postgres:// or postgresql:// URL." };
  }
  const host = normalizeHost(parsed.hostname);
  if (!host) return { ok: false, error: "DATABASE_URL has no usable host." };
  let username = "";
  try {
    username = decodeURIComponent(parsed.username || "").toLowerCase();
  } catch {
    username = String(parsed.username || "").toLowerCase();
  }

  const productionRef = PRODUCTION_REFS.find(
    (ref) => host === ref || host.includes(ref) || username.includes(ref),
  );
  const productionHost = PRODUCTION_HOSTS.includes(host);
  const local = LOCAL_HOSTS.includes(host);
  const testHost = ALLOWED_TEST_HOSTS.includes(host);

  let kind = "unknown";
  if (productionRef || productionHost) kind = "production";
  else if (local) kind = "local";
  else if (testHost) kind = "test";

  return {
    ok: true,
    host,
    username,
    kind,
    productionRef: productionRef ?? null,
    productionHost,
  };
}

/**
 * Validate a write target. `target` must be "test" or "prod"; `--dry` is handled by the
 * caller (dry runs do not connect and never authorize a write).
 * Returns { ok: true, host, kind } or { ok: false, code, message }.
 */
export function validateApplyTarget({
  databaseUrl,
  target,
  confirmProduction = false,
  yes = false,
} = {}) {
  if (target !== "test" && target !== "prod") {
    return {
      ok: false,
      code: "target_required",
      message:
        "Refusing database write: pass --target=test or --target=prod explicitly. Production additionally requires --confirm-production and interactive host typing; --yes is refused for production. Run without --dry to write; --dry only lists files.",
    };
  }

  const info = describeDatabaseUrl(databaseUrl);
  if (!info.ok) {
    return { ok: false, code: "invalid_url", message: info.error };
  }

  if (target === "test") {
    if (confirmProduction) {
      return {
        ok: false,
        code: "confirm_without_prod",
        message: "Refusing write: --confirm-production is only valid with --target=prod.",
      };
    }
    if (info.kind === "production") {
      return {
        ok: false,
        code: "test_target_is_production",
        message: `Refusing --target=test: DATABASE_URL resolves to the production project/host (${info.host}). Choose a local database or the allowed USOP-TEST pooler host, and never reuse production credentials.`,
      };
    }
    if (info.kind !== "local" && info.kind !== "test") {
      return {
        ok: false,
        code: "test_target_not_allowed",
        message: `Refusing --target=test: host ${info.host} is neither localhost nor an allowed test host (${ALLOWED_TEST_HOSTS.join(", ")}).`,
      };
    }
    return { ok: true, host: info.host, kind: info.kind };
  }

  // target === "prod"
  if (!confirmProduction) {
    return {
      ok: false,
      code: "production_confirm_required",
      message:
        "Refusing production write: --target=prod also requires --confirm-production and interactive typing of the production host name. --yes is not accepted for production.",
    };
  }
  if (yes) {
    return {
      ok: false,
      code: "production_yes_refused",
      message:
        "Refusing production write: --yes is not accepted for production. An operator must type the production host name interactively (with --target=prod --confirm-production).",
    };
  }
  if (info.kind !== "production") {
    return {
      ok: false,
      code: "prod_target_mismatch",
      message: `Refusing --target=prod: DATABASE_URL host ${info.host} is not the known production project/host.`,
    };
  }
  return { ok: true, host: info.host, kind: "production" };
}

/**
 * Parse apply-sql CLI arguments. Unknown arguments are rejected rather than ignored so a
 * typo cannot silently change safety behaviour (for example --target=prodd).
 * Returns { ok: true, options } or { ok: false, error }.
 */
export function parseApplyArgs(argv = []) {
  const options = {
    dry: false,
    yes: false,
    force: false,
    target: null,
    confirmProduction: false,
    file: null,
  };
  const list = Array.isArray(argv) ? argv : [];
  for (let i = 0; i < list.length; i += 1) {
    const arg = String(list[i] ?? "");
    if (arg === "--dry") options.dry = true;
    else if (arg === "--yes") options.yes = true;
    else if (arg === "--force") options.force = true;
    else if (arg === "--confirm-production") options.confirmProduction = true;
    else if (arg === "--target" || arg.startsWith("--target=")) {
      let value;
      if (arg === "--target") {
        value = list[i + 1];
        i += 1;
      } else {
        value = arg.slice("--target=".length);
      }
      if (value !== "test" && value !== "prod") {
        return {
          ok: false,
          error: `Unknown --target value ${JSON.stringify(value ?? "")}; expected test or prod.`,
        };
      }
      if (options.target) return { ok: false, error: "Specify --target only once." };
      options.target = value;
    } else if (arg === "--file" || arg.startsWith("--file=")) {
      let value;
      if (arg === "--file") {
        value = list[i + 1];
        i += 1;
      } else {
        value = arg.slice("--file=".length);
      }
      value = String(value ?? "").trim();
      if (!value) return { ok: false, error: "--file requires a path to a .sql file." };
      if (options.file) return { ok: false, error: "Specify --file only once." };
      options.file = value;
    } else {
      return { ok: false, error: `Unknown argument ${JSON.stringify(arg)}.` };
    }
  }
  if (options.file && !options.file.toLowerCase().endsWith(".sql")) {
    return { ok: false, error: "--file must point to a .sql file." };
  }
  if (options.file && options.force) {
    return { ok: false, error: "--force is only valid for migration mode, not --file." };
  }
  if (options.confirmProduction && options.target !== "prod") {
    return { ok: false, error: "--confirm-production is only valid with --target=prod." };
  }
  return { ok: true, options };
}
