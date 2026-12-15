import { describe, expect, it } from "vitest";
import { REQUIRED_SERVER_ENV, envPresence } from "../src/lib/health-config";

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
});
