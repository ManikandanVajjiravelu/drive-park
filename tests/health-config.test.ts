import { describe, expect, it } from "vitest";
import { REQUIRED_SERVER_ENV, envPresence, tokenMatches } from "../src/lib/health-config";

describe("envPresence", () => {
  it("returns true for every required variable when all are set", () => {
    const env = Object.fromEntries(REQUIRED_SERVER_ENV.map((key) => [key, "set"]));
    const presence = envPresence(env);
    expect(Object.values(presence).every((value) => value === true)).toBe(true);
  });

  it("returns false for missing, empty and whitespace-only values", () => {
    const presence = envPresence({
      SUPABASE_URL: "https://example.supabase.co",
      SUPABASE_PUBLISHABLE_KEY: "",
      RAZORPAY_KEY_ID: "   ",
    });
    expect(presence.SUPABASE_URL).toBe(true);
    expect(presence.SUPABASE_PUBLISHABLE_KEY).toBe(false);
    expect(presence.RAZORPAY_KEY_ID).toBe(false);
    expect(presence.SUPABASE_SERVICE_ROLE_KEY).toBe(false);
  });

  it("has a boolean for every required variable and nothing else", () => {
    const presence = envPresence({});
    expect(Object.keys(presence).sort()).toEqual([...REQUIRED_SERVER_ENV].sort());
    expect(Object.values(presence).every((value) => typeof value === "boolean")).toBe(true);
  });

  it("never contains a value, only presence", () => {
    const secret = "super-secret-value-should-not-leak";
    const env = Object.fromEntries(REQUIRED_SERVER_ENV.map((key) => [key, secret]));
    const serialised = JSON.stringify(envPresence(env));
    expect(serialised).not.toContain(secret);
    expect(serialised).not.toContain("super");
    for (const value of Object.values(envPresence(env))) {
      expect(typeof value).toBe("boolean");
    }
  });

  it("includes HEALTH_TOKEN as a presence boolean, never its value", () => {
    expect(REQUIRED_SERVER_ENV).toContain("HEALTH_TOKEN");
    const presence = envPresence({ HEALTH_TOKEN: "health-token-sentinel-xyz" });
    expect(presence.HEALTH_TOKEN).toBe(true);
    expect(JSON.stringify(presence)).not.toContain("health-token-sentinel-xyz");
  });
});

describe("tokenMatches", () => {
  it("is true only for an exactly matching token", () => {
    expect(tokenMatches("secret-token", "secret-token")).toBe(true);
  });

  it("is false when any character differs, first or last", () => {
    expect(tokenMatches("Xecret-token", "secret-token")).toBe(false);
    expect(tokenMatches("secret-tokeX", "secret-token")).toBe(false);
  });

  it("is false on a length mismatch", () => {
    expect(tokenMatches("secret-token-extra", "secret-token")).toBe(false);
    expect(tokenMatches("short", "secret-token")).toBe(false);
  });

  it("trims both sides and treats trimmed-empty as absent", () => {
    expect(tokenMatches("  secret-token  ", " secret-token ")).toBe(true);
    expect(tokenMatches("   ", "   ")).toBe(false);
    expect(tokenMatches("", "secret-token")).toBe(false);
    expect(tokenMatches("secret-token", "")).toBe(false);
  });

  it("is null/undefined safe and case-sensitive", () => {
    expect(tokenMatches(null, "secret-token")).toBe(false);
    expect(tokenMatches(undefined, "secret-token")).toBe(false);
    expect(tokenMatches("secret-token", null)).toBe(false);
    expect(tokenMatches("secret-token", undefined)).toBe(false);
    expect(tokenMatches("SECRET-TOKEN", "secret-token")).toBe(false);
  });
});
