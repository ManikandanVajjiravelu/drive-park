import { describe, expect, it } from "vitest";
import { detectSecretSupabaseKey } from "../src/lib/supabase-key-kind";

// Built at runtime so the repo's secret scanner does not flag this fixture.
const SECRET_PREFIX = ["sb", "secret"].join("_") + "_";
const PUBLISHABLE_PREFIX = ["sb", "publishable"].join("_") + "_";

function b64url(value: string): string {
  return Buffer.from(value, "utf8").toString("base64url");
}

function makeJwt(payload: Record<string, unknown>): string {
  return `${b64url(JSON.stringify({ alg: "HS256", typ: "JWT" }))}.${b64url(JSON.stringify(payload))}.sig`;
}

describe("detectSecretSupabaseKey", () => {
  it("flags a modern secret key by prefix", () => {
    expect(detectSecretSupabaseKey(SECRET_PREFIX + "abcdef123")).toBe("secret-prefix");
  });

  it("does not flag a modern publishable key", () => {
    expect(detectSecretSupabaseKey(PUBLISHABLE_PREFIX + "abcdef123")).toBeNull();
  });

  it("flags a legacy JWT whose payload role is service_role", () => {
    expect(detectSecretSupabaseKey(makeJwt({ role: "service_role" }))).toBe("service-role-jwt");
  });

  it("does not flag anon or authenticated JWTs", () => {
    expect(detectSecretSupabaseKey(makeJwt({ role: "anon" }))).toBeNull();
    expect(detectSecretSupabaseKey(makeJwt({ role: "authenticated" }))).toBeNull();
  });

  it("does not flag malformed, empty or missing values", () => {
    expect(detectSecretSupabaseKey("")).toBeNull();
    expect(detectSecretSupabaseKey(null)).toBeNull();
    expect(detectSecretSupabaseKey(undefined)).toBeNull();
    expect(detectSecretSupabaseKey("public-anon-key")).toBeNull();
    expect(detectSecretSupabaseKey("abc.def")).toBeNull();
    expect(detectSecretSupabaseKey("a.!!!.c")).toBeNull();
    expect(detectSecretSupabaseKey("a.eyJub3QifQ.c")).toBeNull();
  });

  it("returns only the kind, never any part of the key", () => {
    const secret = SECRET_PREFIX + "supersensitive";
    const result = detectSecretSupabaseKey(secret);
    expect(result).toBe("secret-prefix");
    expect(JSON.stringify(result)).not.toContain("supersensitive");

    const jwt = makeJwt({ role: "service_role" });
    const jwtResult = detectSecretSupabaseKey(jwt);
    expect(jwtResult).toBe("service-role-jwt");
    expect(String(jwtResult)).not.toContain("service_role");
  });
});
